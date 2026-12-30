<?php
// Execute in the panel image. No active database, daemon or external service required.
use App\Models\Server;
use App\Services\ServerService;
use App\Protocols\SingBox;
use App\Protocols\General;
use App\Http\Requests\Admin\ServerSave;
use Illuminate\Support\Facades\Validator;

require '/www/vendor/autoload.php';
$app = require '/www/bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
set_exception_handler(static function (Throwable $e): never {
    fwrite(STDERR, get_class($e) . ' at ' . $e->getFile() . ':' . $e->getLine() . PHP_EOL);
    exit(2);
});
config(['database.default'=>'sqlite','database.connections.sqlite.database'=>':memory:']);
function checkThat(bool $ok, string $test): void {
    if (!$ok) {fwrite(STDERR, "FAIL: $test\n"); exit(1);}
    echo "PASS: $test\n";
}
$db=Illuminate\Support\Facades\DB::connection();
$db->statement('create table v2_server (id integer primary key, type text, code text, rate real, name, host, server_port, port, protocol_settings, group_ids, show, enabled, transfer_enable, u, d, sort, cert_config, created_at, updated_at, unique(type,code))');
$private = random_bytes(32);
$encode = static fn($key) => rtrim(strtr(base64_encode($key), '+/', '-_'), '=');
$identity = ['server_name'=>'test.example', 'server_port'=>9443, 'private_key'=>$encode($private),
             'public_key'=>$encode(sodium_crypto_scalarmult_base($private)), 'short_id'=>bin2hex(random_bytes(8))];
$node = new Server(['type'=>'anytls', 'name'=>'loop', 'host'=>'127.0.0.1', 'port'=>30201, 'server_port'=>30201,
  'protocol_settings'=>['security'=>'reality','reality_settings'=>$identity, 'utls'=>['enabled'=>true, 'fingerprint'=>'chrome']],
  'cert_config'=>['mode'=>'self']]);
checkThat(data_get($node->protocol_settings,'security') === 'reality', 'model keeps AnyReality after cast');
$cfg = ServerService::buildNodeConfig($node);
checkThat(($cfg['tls']??0) === 2 && $cfg['tls_settings']['private_key'] === $identity['private_key']
    && $cfg['tls_settings']['short_id'] === $identity['short_id'] && (int)$cfg['tls_settings']['server_port'] === 9443
    && !isset($cfg['cert_config']) && is_array($cfg['padding_scheme']), 'machine gets REALITY credentials without cert or ACME');
$plain = clone $node;
$plain->protocol_settings = ['tls'=>['server_name'=>'tls.example']];
$plainCfg = ServerService::buildNodeConfig($plain);
checkThat($plainCfg['server_name']==='tls.example' && $plainCfg['cert_config']['cert_mode']==='self'
  && !isset($plainCfg['tls_settings']['private_key']), 'existing TLS and certificate configuration survives');
class SubProbe extends SingBox {
    public function exportOne(): array {return $this->buildAnyTLS('probe', $this->servers[0]);}
    public function countServers(): int {return count($this->servers);}
}
class FallbackProbe extends General {
    public function countServers(): int {return count($this->servers);}
}
$server = $node->toArray();
$client = (new SubProbe([], [$server], 'sing-box', '1.14.9'))->exportOne();
checkThat(($client['tls']['reality']['public_key']??null)===$identity['public_key']
    && $client['tls']['reality']['short_id']===$identity['short_id'] && $client['tls']['utls']['enabled']
    && $client['tls']['server_name']==='test.example' && !isset($client['tls']['alpn'])
    && !str_contains(json_encode($client),$identity['private_key']), 'subscribe with matching public material only');
checkThat((new FallbackProbe([],[$server,$plain->toArray()]))->countServers()===1, 'no fallback from REALITY to plain TLS');
checkThat((new SubProbe([],[$server],'sing-box','1.11.0'))->countServers()===0, 'pre-AnyTLS version filtered');
$server['protocol_settings']['reality_settings']['public_key']='';
checkThat((new SubProbe([],[$server]))->countServers()===0, 'incomplete REALITY never falls back');

$valid = $node->toArray() + ['rate'=>1];
$valid['cert_config'] = ['mode'=>'none'];
$validate = static function (array $params): bool {
    $r = ServerSave::create('/', 'POST', $params);
    $v = Validator::make($params, $r->rules());
    if (method_exists($r,'withValidator')) $r->withValidator($v);
    return $v->passes();
};
checkThat($validate($valid), 'valid REALITY accepted');
foreach (['public_key'=>$encode(random_bytes(32)), 'private_key'=>'', 'server_port'=>65536, 'short_id'=>'abc', 'server_name'=>'https://bad/'] as $key=>$bad) {
    $invalid = $valid;
    $invalid['protocol_settings']['reality_settings'][$key] = $bad;
    checkThat(!$validate($invalid), "invalid $key rejected");
}
checkThat($validate($plain->toArray()+['rate'=>1]), 'ordinary AnyTLS saved without REALITY');

$c = new App\Http\Controllers\V2\Admin\Server\ManageController();
checkThat(method_exists($c,'realityKey'), 'admin key generator available');
$res = $c->realityKey();
$keys = $res->getData(true)['data'];
checkThat($res->headers->hasCacheControlDirective('no-store') && $validate(array_replace_recursive($valid, ['protocol_settings'=>['reality_settings'=>$keys]])), 'generated keys valid and never cached');
$machine = new App\Models\ServerMachine();
$machine->id=42;
$machine->token=bin2hex(random_bytes(16));
$class = App\Http\Controllers\V2\Admin\Server\MachineController::class;
$cmd = (new ReflectionMethod($class, 'buildInstallCommand'))->invoke(new $class, Illuminate\Http\Request::create('https://local.test/'), $machine);
checkThat(str_contains($cmd,'installer/install.sh --managed') && !str_contains($cmd,$machine->token), 'local installer command excludes machine credential');

$db->statement('create table v2_admin_audit_log (admin_id,action,method,uri,request_data,ip,created_at,updated_at)');
$req=Illuminate\Http\Request::create('/api/v2/test/server/manage/save?token=sensitive-query','POST',$valid);
$req->setUserResolver(fn()=>(object)['id'=>1,'is_admin'=>true]);
(new App\Http\Middleware\RequestLog())->handle($req,fn()=>response('ok'));
$audit=$db->table('v2_admin_audit_log')->first();
checkThat($audit && str_contains($audit->request_data, 'loop') && !str_contains(json_encode($audit),$identity['private_key']) && !str_contains($audit->uri,'sensitive-query'), 'audit excludes private keys and query credentials');

$db->table('v2_server')->insert($node->getAttributes()+['code'=>'duplicate','group_ids'=>'["1"]','show'=>1,'enabled'=>1]);
$u=new App\Models\User();
$u->group_id=1;
$u->uuid=Illuminate\Support\Str::uuid()->toString();
$rows=ServerService::getAvailableServers($u);
checkThat(count($rows)===1 && !str_contains(json_encode($rows),$identity['private_key']) && !isset($rows[0]['cert_config']), 'no machine secrets in subscription hook data');

$legacy = new Server(['type'=>'vmess','host'=>'localhost','port'=>30002,'server_port'=>30002,'protocol_settings'=>['tls'=>1,'network'=>'ws']]);
$db->table('v2_server')->insert($legacy->getAttributes()+['group_ids'=>'["1"]','show'=>1,'enabled'=>1]);
checkThat(count(ServerService::getAvailableServers($u))===2,'integer TLS flags coexist with TLS objects');

$db->table('v2_server')->where('type','anytls')->update(['enabled'=>0]);
checkThat(count(ServerService::getAvailableServers($u))===1,'disabled nodes removed from user subscriptions');

// During reassignment a Workerman connection can still point at the old owner.
$db->statement('alter table v2_server add column machine_id integer');
$db->statement('create table v2_server_machine (id integer primary key, is_active integer)');
$db->table('v2_server_machine')->insert([['id'=>41,'is_active'=>1],['id'=>42,'is_active'=>1]]);
$db->table('v2_server')->where('id',1)->update(['enabled'=>1,'machine_id'=>41]);
$socket = new class extends Workerman\Connection\TcpConnection {
    public int $machineId = 41;
    public array $machineNodeIds = [1];
    public array $sent = [];
    public function __construct() {}
    public function __destruct() {}
    public function send(mixed $sendBuffer, bool $raw = false): ?bool {$this->sent[]=$sendBuffer;return true;}
};
App\Services\NodeRegistry::addMachine(41,$socket);
App\Services\NodeRegistry::add(1,$socket);
checkThat(App\Services\NodeRegistry::send(1,'sync.config',['config'=>$cfg]),'current owner receives its configuration');
$db->table('v2_server')->where('id',1)->update(['machine_id'=>42]);
checkThat(!App\Services\NodeRegistry::send(1,'sync.config',['config'=>$cfg]) && count($socket->sent)===1, 'no new config delivered to stale machine socket');
checkThat(!App\Services\NodeRegistry::send(1,'sync.users',['users'=>[]]),'stale socket receives no user secrets');
$db->table('v2_server')->where('id',1)->update(['machine_id'=>41]);
$db->table('v2_server_machine')->where('id',41)->update(['is_active'=>0]);
checkThat(!App\Services\NodeRegistry::send(1,'sync.config',['config'=>$cfg]),'inactive owner receives no config');

// A real constraint error contains the bound values in its message. Inspect the
// logger event in memory rather than copying sensitive log text into the test output.
$records=[];
Illuminate\Support\Facades\Log::listen(function ($event) use (&$records) {
    $records[]=$event->message.json_encode($event->context);
});
$duplicate=$valid + ['code'=>'duplicate'];
$request=ServerSave::create('/', 'POST', $duplicate);
$v=Validator::make($duplicate,$request->rules());
$request->withValidator($v);
$request->setValidator($v);
$response=$c->save($request);
checkThat($response->status()>=400, 'database conflict rejected');
checkThat(count($records)>0 && str_contains(implode('', $records), 'UniqueConstraintViolationException'), 'database conflict really is a uniqueness violation, not a schema error');
checkThat(!str_contains(implode('', $records),$identity['private_key']), 'database conflict logs never contain key material');
$switched=clone $node;
$switched->protocol_settings=['security'=>'tls','tls'=>null];
$switchedCfg=ServerService::buildNodeConfig($switched);
checkThat(!isset($switchedCfg['tls_settings']['private_key']) && $switchedCfg['server_name']===$switched->host,'legacy null TLS options default to the public host');
