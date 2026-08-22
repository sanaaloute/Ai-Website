<?php

use App\Enums\ProxyTypes;
use App\Models\Server;
use Illuminate\Support\Facades\Log;
use Symfony\Component\Yaml\Yaml;

beforeEach(function () {
    Log::spy();
});

function createMockServer(string $proxyType = 'TRAEFIK', bool $isSwarm = false): Server
{
    $server = Mockery::mock(Server::class)->makePartial();
    $server->shouldReceive('isFunctional')->andReturn(true);
    $server->shouldReceive('isSwarm')->andReturn($isSwarm);
    $server->shouldReceive('proxyType')->andReturn($proxyType);
    $server->shouldReceive('proxyPath')->andReturn('/data/coolify/proxy');
    $server->shouldReceive('getAttribute')->with('id')->andReturn(1);
    $server->shouldReceive('getAttribute')->with('name')->andReturn('Test Server');
    $server->shouldReceive('getAttribute')->with('standaloneDockers')->andReturn(collect([
        (object) ['network' => 'coolify'],
    ]));
    $server->shouldReceive('getAttribute')->with('swarmDockers')->andReturn(collect());
    $server->shouldReceive('getAttribute')->with('proxy')->andReturn(new \Spatie\SchemalessAttributes\SchemalessAttributes(
        $server,
        'proxy',
        []
    ));

    return $server;
}

it('uses default ports when no custom config is set', function () {
    config()->set('constants.proxy.http_port', 80);
    config()->set('constants.proxy.https_port', 443);
    config()->set('constants.proxy.http3_port', 443);
    config()->set('constants.proxy.dashboard_port', 8080);

    $mock = Mockery::mock('overload:App\Actions\Proxy\SaveProxyConfiguration');
    $mock->shouldReceive('run')->once();

    $server = createMockServer();
    $yaml = generateDefaultProxyConfiguration($server);
    $config = Yaml::parse($yaml);

    $ports = data_get($config, 'services.traefik.ports');
    expect($ports)->toContain('80:80')
        ->toContain('443:443')
        ->toContain('443:443/udp')
        ->toContain('8080:8080');
});

it('uses custom ports from configuration for traefik', function () {
    config()->set('constants.proxy.http_port', 8080);
    config()->set('constants.proxy.https_port', 8443);
    config()->set('constants.proxy.http3_port', 8443);
    config()->set('constants.proxy.dashboard_port', 9090);

    $mock = Mockery::mock('overload:App\Actions\Proxy\SaveProxyConfiguration');
    $mock->shouldReceive('run')->once();

    $server = createMockServer();
    $yaml = generateDefaultProxyConfiguration($server);
    $config = Yaml::parse($yaml);

    $ports = data_get($config, 'services.traefik.ports');
    expect($ports)->toContain('8080:80')
        ->toContain('8443:443')
        ->toContain('8443:443/udp')
        ->toContain('9090:8080');
});

it('uses custom ports from configuration for caddy', function () {
    config()->set('constants.proxy.http_port', 8080);
    config()->set('constants.proxy.https_port', 8443);
    config()->set('constants.proxy.http3_port', 8443);

    $mock = Mockery::mock('overload:App\Actions\Proxy\SaveProxyConfiguration');
    $mock->shouldReceive('run')->once();

    $server = createMockServer(ProxyTypes::CADDY->value);
    $yaml = generateDefaultProxyConfiguration($server);
    $config = Yaml::parse($yaml);

    $ports = data_get($config, 'services.caddy.ports');
    expect($ports)->toContain('8080:80')
        ->toContain('8443:443')
        ->toContain('8443:443/udp');
});

it('keeps internal entrypoints unchanged for traefik', function () {
    config()->set('constants.proxy.http_port', 8080);

    $mock = Mockery::mock('overload:App\Actions\Proxy\SaveProxyConfiguration');
    $mock->shouldReceive('run')->once();

    $server = createMockServer();
    $yaml = generateDefaultProxyConfiguration($server);
    $config = Yaml::parse($yaml);

    $commands = data_get($config, 'services.traefik.command');
    expect($commands)->toContain('--entrypoints.http.address=:80')
        ->toContain('--entrypoints.https.address=:443');
});

it('keeps healthcheck using internal port for traefik', function () {
    config()->set('constants.proxy.http_port', 8080);

    $mock = Mockery::mock('overload:App\Actions\Proxy\SaveProxyConfiguration');
    $mock->shouldReceive('run')->once();

    $server = createMockServer();
    $yaml = generateDefaultProxyConfiguration($server);
    $config = Yaml::parse($yaml);

    $healthcheck = data_get($config, 'services.traefik.healthcheck.test');
    expect($healthcheck)->toBe('wget -qO- http://localhost:80/ping || exit 1');
});
