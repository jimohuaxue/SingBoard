package service

import (
	"strings"
	"testing"

	"github.com/cedar2025/xboard-node/internal/config"
	"github.com/cedar2025/xboard-node/internal/kernel"
	"github.com/cedar2025/xboard-node/internal/model"
)

func TestAnyRealityIgnoresCertificates(t *testing.T) {
	cfg := &config.Config{
		Kernel: config.KernelConfig{Type: "singbox"},
		Cert:   config.CertConfig{CertMode: "file", CertFile: t.TempDir() + "/missing.pem"},
		Standalone: &config.StandaloneConfig{
			Enabled: true,
			Node:    config.StandaloneNodeConfig{Protocol: "anytls", TLS: 2},
		},
	}
	s := New(cfg)
	// Missing REALITY settings should be reported before trying an unrelated local PEM.
	if err := s.Run(t.Context()); err == nil || !strings.Contains(err.Error(), "reality tls requires tls_settings") {
		t.Errorf("expected REALITY validation instead of certificate loading, got %v", err)
	}
	spec := &model.NodeSpec{
		Protocol:    "anytls",
		TLS:         2,
		TLSSettings: map[string]any{"private_key": "test-key", "server_name": "example.test"},
		CertConfig:  &config.CertConfig{CertMode: "dns"},
	}
	if err := validateNodeRuntime(cfg, s.kernel.Protocols(), spec, kernel.TLSCert{}); err != nil {
		t.Errorf("unexpected certificate validation: %v", err)
	}
	spec.CertConfig.CertMode = "self"
	s.applyRemoteOverrides(t.Context(), spec)
	if s.cert.HasCert() || cfg.Cert.CertMode != "file" {
		t.Error("REALITY should not provision or override certificates")
	}
}

func TestAnyRealityFirstUsersFromPush(t *testing.T) {
	t.Run("users before config", func(t *testing.T) {
		k := &fakeKernel{}
		s := newTestService(k)
		users := []model.UserSpec{{ID: 1, UUID: "one"}, {ID: 2, UUID: "two"}}
		s.applyUserUpdate(t.Context(), users, computeUserHash(users))
		s.applyUserDelta(t.Context(), "remove", users[:1])
		if k.IsRunning() || len(s.lastUsers) != 1 || s.lastUsers[0].ID != 2 {
			t.Fatal("lost pending snapshot or started without config")
		}
		s.lastConfig = &model.NodeSpec{Protocol: "anytls", TLS: 2}
		s.applyChanges(t.Context(), true, false)
		if !k.IsRunning() || len(s.appliedState.Users) != 1 || s.appliedState.Users[0].ID != 2 {
			t.Fatal("did not start with buffered users")
		}
	})
	for _, action := range []string{"sync", "add"} {
		t.Run(action, func(t *testing.T) {
			k := &fakeKernel{}
			s := newTestService(k)
			s.lastConfig = &model.NodeSpec{Protocol: "anytls", TLS: 2}
			users := []model.UserSpec{{ID: 1, UUID: "user-1", SpeedLimit: 8}}
			if action == "sync" {
				s.applyUserUpdate(t.Context(), users, computeUserHash(users))
			} else {
				s.applyUserDelta(t.Context(), "add", users)
			}
			if !k.IsRunning() || len(s.appliedState.Users) != 1 || k.speedLimitFunc("user-1") == nil {
				t.Fatal("first nonempty user snapshot did not start kernel with user and limiter")
			}
		})
	}
}

func TestAnyRealityRejectsBadSettingsBeforeReload(t *testing.T) {
	s := New(&config.Config{Kernel: config.KernelConfig{Type: "singbox"}})
	for _, ids := range []any{nil, "abcd", []any{"0123", "cd"}, []string{"0123", "cd"}} {
		spec := &model.NodeSpec{Protocol: "anytls", TLS: 2, TLSSettings: map[string]any{
			"private_key": strings.Repeat("A", 43), "server_name": "localhost", "short_id": ids, "server_port": "8443",
		}}
		if err := s.prepareNodeRuntime(t.Context(), spec); err != nil {
			t.Errorf("valid settings with short_id %v: %v", ids, err)
		}
	}
	t.Run("padding_scheme", func(t *testing.T) {
		spec := &model.NodeSpec{Protocol: "anytls", TLS: 2, PaddingScheme: "stop=bad",
			TLSSettings: map[string]any{"private_key": strings.Repeat("A", 43), "server_name": "localhost"}}
		if err := s.prepareNodeRuntime(t.Context(), spec); err == nil || !strings.Contains(err.Error(), "padding_scheme") {
			t.Fatalf("expected invalid padding_scheme to be rejected, got %v", err)
		}
	})
	for name, field := range map[string]any{
		"private_key": "not-a-32-byte-key",
		"short_id":    []any{"abcd", "0123456789abcdef00"},
		"server_port": "99999",
	} {
		t.Run(name, func(t *testing.T) {
			settings := map[string]any{
				"private_key": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", "short_id": "1234",
				"server_name": "localhost", "server_port": 8443,
			}
			settings[name] = field
			spec := &model.NodeSpec{Protocol: "anytls", TLS: 2, TLSSettings: settings}
			if err := s.prepareNodeRuntime(t.Context(), spec); err == nil || !strings.Contains(err.Error(), name) {
				t.Fatalf("expected invalid %s to be rejected, got %v", name, err)
			}
		})
	}
}

func TestAnyTLSRuntime(t *testing.T) {
	cfg := &config.Config{Kernel: config.KernelConfig{Type: "singbox"}}
	settings := map[string]any{"private_key": "test-key", "server_name": "example.test", "server_port": 8443, "short_id": "aabb"}
	for _, tt := range []struct {
		name     string
		tls      int
		settings map[string]any
		wantErr  string
	}{
		{"REALITY without certificate", 2, settings, ""},
		{"missing settings", 2, nil, "reality tls requires tls_settings"},
		{"missing key", 2, map[string]any{"server_name": "example.test"}, "reality tls requires tls_settings.private_key"},
		{"missing target", 2, map[string]any{"private_key": "test-key"}, "reality tls requires tls_settings.server_name or tls_settings.dest"},
		{"ordinary TLS still needs certificate", 1, settings, `protocol "anytls" requires TLS certificate files`},
		{"implicit TLS still needs certificate", 0, nil, `protocol "anytls" requires TLS certificate files`},
	} {
		t.Run(tt.name, func(t *testing.T) {
			spec := &model.NodeSpec{Protocol: "anytls", TLS: tt.tls, TLSSettings: tt.settings}
			err := validateNodeRuntime(cfg, []string{"anytls"}, spec, kernel.TLSCert{})
			if (err == nil && tt.wantErr != "") || (err != nil && err.Error() != tt.wantErr) {
				t.Fatalf("validation: got %v, want %q", err, tt.wantErr)
			}
		})
	}
}
