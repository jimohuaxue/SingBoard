//go:build with_utls

package service

import (
	"bufio"
	"context"
	"crypto/ecdh"
	"crypto/rand"
	"crypto/tls"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	stdlog "log"
	"maps"
	"net"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/cedar2025/xboard-node/internal/config"
	"github.com/cedar2025/xboard-node/internal/controlplane"
	"github.com/cedar2025/xboard-node/internal/model"
	"github.com/sagernet/sing-box/log"
	"github.com/sagernet/sing-box/option"
	"github.com/sagernet/sing-box/protocol/anytls"
	M "github.com/sagernet/sing/common/metadata"
)

// Use the actual panel REST decoder, sing-box listener, REALITY handshake and
// AnyTLS client. All three HTTP fixtures and the node listen on loopback.
func TestAnyRealityLoopback(t *testing.T) {
	key, err := ecdh.X25519().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	pub := base64.RawURLEncoding.EncodeToString(key.PublicKey().Bytes())
	handshake := httptest.NewUnstartedServer(nil)
	// REALITY intentionally drops its TLS cover connection after ServerHello.
	handshake.Config.ErrorLog = stdlog.New(io.Discard, "", 0)
	handshake.TLS = &tls.Config{MinVersion: tls.VersionTLS13, CurvePreferences: []tls.CurveID{tls.X25519}}
	handshake.EnableHTTP2 = true
	handshake.StartTLS()
	defer handshake.Close()

	var hits atomic.Int32
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		io.WriteString(w, "response:"+r.URL.Path)
	}))
	defer target.Close()

	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := listener.Addr().(*net.TCPAddr).Port
	listener.Close()
	first := model.UserSpec{ID: 21, UUID: "aaaaaaaa-1111-2222-3333-444444444444"}
	second := model.UserSpec{ID: 22, UUID: "bbbbbbbb-5555-6666-7777-888888888888"}
	const shortID = "a1b2c3d4"
	panel := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v2/server/handshake":
			io.WriteString(w, `{"websocket":{"enabled":false}}`)
		case "/api/v1/server/UniProxy/config":
			json.NewEncoder(w).Encode(map[string]any{
				"protocol": "anytls", "server_port": port, "listen_ip": "127.0.0.1", "tls": 2,
				"padding_scheme": []string{"stop=2", "0=30-30", "1=100-400"},
				"tls_settings": map[string]any{
					"server_name": "localhost", "server_port": handshake.Listener.Addr().(*net.TCPAddr).Port,
					"private_key": base64.RawURLEncoding.EncodeToString(key.Bytes()), "short_id": shortID,
				},
			})
		case "/api/v1/server/UniProxy/user":
			fmt.Fprintf(w, `{"users":[{"id":%d,"uuid":%q}]}`, first.ID, first.UUID)
		default:
			http.NotFound(w, r)
		}
	}))
	defer panel.Close()
	s := New(&config.Config{
		Kernel: config.KernelConfig{
			Type: "singbox", LogLevel: "fatal", ConfigDir: t.TempDir(),
			// The normal private-address block stays in place outside this one test endpoint.
			CustomRoute: []map[string]any{{
				"ip_cidr": "127.0.0.1/32", "port": target.Listener.Addr().(*net.TCPAddr).Port, "outbound": "direct",
			}},
		},
		Panel: config.PanelConfig{URL: panel.URL, NodeID: 1, NodeType: "anytls"},
	})
	ctx := t.Context()
	if err := s.initialSetup(ctx); err != nil {
		t.Fatal(err)
	}
	defer s.kernel.Stop()
	if s.cert.HasCert() || s.lastConfig.PaddingScheme != "stop=2\n0=30-30\n1=100-400" {
		t.Fatal("unexpected certificate or padding after bootstrap")
	}

	// Always establish a new client session, including for negative checks:
	// reusing an already authenticated AnyTLS stream would mask a failed update.
	check := func(user model.UserSpec, sid string, allowed bool) {
		t.Helper()
		before := hits.Load()
		clientCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
		defer cancel()
		tlsOptions := &option.OutboundTLSOptions{Enabled: true, ServerName: "localhost"}
		if sid == "" {
			tlsOptions.Certificate = []string{string(s.cert.TLSCert().CertPEM)}
		} else {
			tlsOptions.UTLS = &option.OutboundUTLSOptions{Enabled: true, Fingerprint: "chrome"}
			tlsOptions.Reality = &option.OutboundRealityOptions{Enabled: true, PublicKey: pub, ShortID: sid}
		}
		client, err := anytls.NewOutbound(clientCtx, nil, log.NewNOPFactory().NewLogger("test"), "client", option.AnyTLSOutboundOptions{
			ServerOptions:               option.ServerOptions{Server: "127.0.0.1", ServerPort: uint16(port)},
			Password:                    user.UUID,
			OutboundTLSOptionsContainer: option.OutboundTLSOptionsContainer{TLS: tlsOptions},
		})
		if err != nil {
			t.Fatal(err)
		}
		defer client.(*anytls.Outbound).Close()
		conn, err := client.DialContext(clientCtx, "tcp", M.ParseSocksaddr(target.Listener.Addr().String()))
		var resp *http.Response
		if err == nil {
			defer conn.Close()
			deadline, _ := clientCtx.Deadline()
			conn.SetDeadline(deadline)
			if _, err = io.WriteString(conn, "GET /probe HTTP/1.1\r\nHost: localhost\r\n\r\n"); err == nil {
				resp, err = http.ReadResponse(bufio.NewReader(conn), nil)
			}
		}
		if !allowed {
			if err == nil || hits.Load() != before {
				t.Fatalf("unauthorized request reached target (user=%d, sid=%s)", user.ID, sid)
			}
			return
		}
		if err != nil {
			t.Fatalf("user %d handshake/request: %v", user.ID, err)
		}
		defer resp.Body.Close()
		body, err := io.ReadAll(resp.Body)
		if err != nil || string(body) != "response:/probe" || hits.Load() != before+1 {
			t.Fatalf("unexpected target response: %q, error: %v", body, err)
		}
		s.trackAndEnforce(ctx)
		traffic := s.tracker.FlushTraffic()
		if n := traffic[user.ID]; n[0] == 0 || n[1] == 0 || len(traffic) != 1 || s.tracker.CurrentOnline()[user.ID] != 1 {
			t.Fatalf("user %d: traffic=%v online=%v", user.ID, traffic, s.tracker.CurrentOnline())
		}
	}
	check(first, shortID, true)
	s.handleWSEvent(ctx, controlplane.Event{Type: controlplane.EventSyncUserDelta, DeltaAction: "add", DeltaUsers: []model.UserSpec{second}})
	check(second, shortID, true)
	s.handleWSEvent(ctx, controlplane.Event{Type: controlplane.EventSyncUserDelta, DeltaAction: "remove", DeltaUsers: []model.UserSpec{first}})
	check(first, shortID, false)

	updated := *s.lastConfig
	updated.TLSSettings = maps.Clone(updated.TLSSettings)
	updated.TLSSettings["short_id"] = "1234abcd"
	s.handleWSEvent(ctx, controlplane.Event{Type: controlplane.EventSyncConfig, Config: &updated})
	check(second, shortID, false)
	check(second, "1234abcd", true)

	// Switch via the polling path to ordinary AnyTLS and verify the self-signed
	// certificate, then switch back without leaking that PEM into REALITY.
	plain := updated
	plain.TLS, plain.TLSSettings = 1, nil
	plain.CertConfig = &config.CertConfig{CertMode: "self", Domain: "localhost"}
	s.applyPullResult(ctx, pullResult{config: &plain, configHash: computeConfigHash(&plain)})
	check(second, "", true)
	s.handleWSEvent(ctx, controlplane.Event{Type: controlplane.EventSyncConfig, Config: &updated})
	check(second, "1234abcd", true)

	invalid := updated
	invalid.TLSSettings = maps.Clone(updated.TLSSettings)
	invalid.TLSSettings["short_id"] = "not-hex"
	s.handleWSEvent(ctx, controlplane.Event{Type: controlplane.EventSyncConfig, Config: &invalid})
	if s.lastConfig != &updated {
		t.Fatal("malformed short ID displaced the running config")
	}
	check(second, "1234abcd", true)
}
