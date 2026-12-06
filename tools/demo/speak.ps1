# Reads narration lines aloud with a built-in Windows voice and saves each as a WAV file.
# record-video.mjs runs this for every line that has no recorded clip in tools/demo/voice.
#
# -List: a JSON file of [{ "id": "...", "text": "..." }]
# -OutDir: where <id>.wav files are written
# -Voice: a voice name such as "Microsoft Zira", "Microsoft Mark" or "Microsoft David"
param(
  [Parameter(Mandatory = $true)][string]$List,
  [Parameter(Mandatory = $true)][string]$OutDir,
  [string]$Voice = 'Microsoft Zira',
  [double]$Rate = 1.0
)
$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime]

$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() |
  Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } |
  Select-Object -First 1

function Wait-Operation($operation, [Type]$resultType) {
  $task = $asTask.MakeGenericMethod($resultType).Invoke($null, @($operation))
  $null = $task.Wait(-1)
  $task.Result
}

$synth = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::new()
$chosen = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices | Where-Object { $_.DisplayName -eq $Voice } | Select-Object -First 1
if ($chosen) { $synth.Voice = $chosen } else { Write-Warning "Voice '$Voice' not found, using $($synth.Voice.DisplayName)" }
$synth.Options.SpeakingRate = $Rate

$lines = Get-Content -Raw -Encoding UTF8 $List | ConvertFrom-Json
foreach ($line in $lines) {
  $stream = Wait-Operation ($synth.SynthesizeTextToStreamAsync($line.text)) ([Windows.Media.SpeechSynthesis.SpeechSynthesisStream])
  $reader = [Windows.Storage.Streams.DataReader]::new($stream.GetInputStreamAt(0))
  $null = Wait-Operation ($reader.LoadAsync([uint32]$stream.Size)) ([uint32])
  $bytes = [byte[]]::new($stream.Size)
  $reader.ReadBytes($bytes)
  [IO.File]::WriteAllBytes((Join-Path $OutDir ($line.id + '.wav')), $bytes)
  $reader.Dispose()
  $stream.Dispose()
}
