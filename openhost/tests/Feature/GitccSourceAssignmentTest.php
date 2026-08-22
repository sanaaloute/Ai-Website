<?php

use App\Livewire\Project\New\PublicGitRepository;
use App\Models\Environment;
use App\Models\GitlabApp;
use App\Models\InstanceSettings;
use App\Models\Project;
use App\Models\Server;
use App\Models\StandaloneDocker;
use App\Models\Team;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Queue;
use Livewire\Livewire;

uses(RefreshDatabase::class);

beforeEach(function () {
    Queue::fake();

    InstanceSettings::unguarded(fn () => InstanceSettings::query()->create(['id' => 0]));

    $this->user = User::factory()->create();
    $this->team = Team::factory()->create();
    $this->user->teams()->attach($this->team, ['role' => 'owner']);

    $this->server = Server::factory()->create(['team_id' => $this->team->id]);
    $this->project = Project::factory()->create(['team_id' => $this->team->id]);
    $this->environment = Environment::factory()->create(['project_id' => $this->project->id]);
    $this->destination = StandaloneDocker::factory()->create([
        'server_id' => $this->server->id,
        'name' => 'dest-'.fake()->unique()->word(),
        'network' => 'coolify-'.fake()->unique()->word(),
    ]);

    $this->actingAs($this->user);
    session(['currentTeam' => $this->team]);
});

describe('PublicGitRepository GitCC source assignment', function () {
    test('assigns GitCC GitlabApp source for www.gitcc.com repository', function () {
        $routeParams = [
            'project_uuid' => $this->project->uuid,
            'environment_uuid' => $this->environment->uuid,
        ];

        $component = Livewire::withUrlParams(['destination' => $this->destination->uuid])
            ->test(PublicGitRepository::class, $routeParams)
            ->set('repository_url', 'https://www.gitcc.com/openhost/examples/tree/main')
            ->call('loadBranch');

        $component->assertSet('git_host', 'www.gitcc.com');
        $component->assertSet('git_repository', 'openhost/examples');
        $component->assertSet('git_branch', 'main');

        $gitSource = $component->get('git_source');
        expect($gitSource)->toBeInstanceOf(GitlabApp::class);
        expect($gitSource->name)->toBe('GitCC');
        expect($gitSource->html_url)->toBe('https://www.gitcc.com');
    });

    test('assigns GitCC GitlabApp source for gitcc.com repository without www', function () {
        $routeParams = [
            'project_uuid' => $this->project->uuid,
            'environment_uuid' => $this->environment->uuid,
        ];

        $component = Livewire::withUrlParams(['destination' => $this->destination->uuid])
            ->test(PublicGitRepository::class, $routeParams)
            ->set('repository_url', 'https://gitcc.com/openhost/examples')
            ->call('loadBranch');

        $component->assertSet('git_host', 'gitcc.com');
        $component->assertSet('git_repository', 'openhost/examples');

        $gitSource = $component->get('git_source');
        expect($gitSource)->toBeInstanceOf(GitlabApp::class);
        expect($gitSource->name)->toBe('GitCC');
    });

    test('does not append .git to GitCC repository URL', function () {
        $routeParams = [
            'project_uuid' => $this->project->uuid,
            'environment_uuid' => $this->environment->uuid,
        ];

        $component = Livewire::withUrlParams(['destination' => $this->destination->uuid])
            ->test(PublicGitRepository::class, $routeParams)
            ->set('repository_url', 'https://www.gitcc.com/openhost/examples')
            ->call('loadBranch');

        $component->assertSet('repository_url', 'https://www.gitcc.com/openhost/examples');
    });

    test('falls back to other source for unknown git hosts', function () {
        $routeParams = [
            'project_uuid' => $this->project->uuid,
            'environment_uuid' => $this->environment->uuid,
        ];

        $component = Livewire::withUrlParams(['destination' => $this->destination->uuid])
            ->test(PublicGitRepository::class, $routeParams)
            ->set('repository_url', 'https://example.com/user/repo')
            ->call('loadBranch');

        $component->assertSet('git_source', 'other');
    });
});
