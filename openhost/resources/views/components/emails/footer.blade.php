{{ Illuminate\Mail\Markdown::parse('---') }}

Thank you,<br>
{{ config('app.name') ?? 'OpenHost' }}

{{ Illuminate\Mail\Markdown::parse('[Contact Support](https://openhost.io/docs/contact)') }}
