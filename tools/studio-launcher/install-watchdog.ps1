$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$data = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'FepoRag'
$node = (Get-Command node.exe -ErrorAction Stop).Source
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$hostExe = Join-Path $data 'FepoRag Watchdog.exe'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent().Name
[IO.Directory]::CreateDirectory($data) | Out-Null

$botTask = 'FepoRag Telegram Bot'
$watchTask = 'FepoRag Studio Watchdog'
foreach ($name in @($botTask, $watchTask)) {
    $existing = Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
    if ($existing -and $existing.Actions[0].Execute -ne $hostExe) {
        throw "A tarefa $name ja existe e pertence a outro executavel."
    }
}
$staged = Join-Path $data ('FepoRag Watchdog ' + [Guid]::NewGuid().ToString('N') + '.exe')
& $compiler /nologo /target:winexe /optimize+ /reference:System.Management.dll "/out:$staged" (Join-Path $PSScriptRoot 'Watchdog.cs')
if ($LASTEXITCODE -ne 0) { throw 'Falha ao compilar o monitor.' }
if (Test-Path -LiteralPath $hostExe) {
    $backup = $staged + '.previous'
    [IO.File]::Replace($staged, $hostExe, $backup)
    Remove-Item -LiteralPath $backup -ErrorAction SilentlyContinue
} else {
    [IO.File]::Move($staged, $hostExe)
}

$triggers = @(
    (New-ScheduledTaskTrigger -AtLogOn -User $identity),
    (New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1))
)
$principal = New-ScheduledTaskPrincipal -UserId $identity -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
$botAction = New-ScheduledTaskAction -Execute $hostExe -Argument ('--bot --repo "{0}" --node "{1}"' -f $root, $node)
$watchAction = New-ScheduledTaskAction -Execute $hostExe -Argument ('--repo "{0}"' -f $root)
Register-ScheduledTask -TaskName $botTask -Action $botAction -Trigger $triggers -Principal $principal -Settings $settings -Force | Out-Null
Register-ScheduledTask -TaskName $watchTask -Action $watchAction -Trigger $triggers -Principal $principal -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName $botTask
Start-ScheduledTask -TaskName $watchTask
