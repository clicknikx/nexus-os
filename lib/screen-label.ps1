$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
$null = [Windows.Storage.Streams.InMemoryRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime]
$null = [Windows.Globalization.Language,Windows.Globalization,ContentType=WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetGenericArguments().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation' + [char]96 + '1' } | Select-Object -First 1
function Complete-Operation($op, [type]$resultType) {
  $task = $asTask.MakeGenericMethod($resultType).Invoke($null,@($op))
  $task.GetAwaiter().GetResult()
}
$payload = [Console]::In.ReadToEnd() | ConvertFrom-Json
$inputStream = [Windows.Storage.Streams.InMemoryRandomAccessStream]::new()
$writer = [Windows.Storage.Streams.DataWriter,Windows.Storage.Streams,ContentType=WindowsRuntime]::new($inputStream)
$writer.WriteBytes([Convert]::FromBase64String($payload.image))
$null = Complete-Operation $writer.StoreAsync() ([uint32])
$null = $writer.DetachStream()
$inputStream.Seek(0)
$decoder = Complete-Operation ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($inputStream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Complete-Operation $decoder.GetSoftwareBitmapAsync() ([Windows.Graphics.Imaging.SoftwareBitmap,Windows.Graphics.Imaging,ContentType=WindowsRuntime])
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if (!$engine) { throw 'OCR language unavailable.' }
$ocr = Complete-Operation ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult,Windows.Foundation,ContentType=WindowsRuntime])
$words = @($payload.label.Trim().ToLowerInvariant() -split '\s+')
$points = @()
foreach ($line in $ocr.Lines) {
  $tokens = @($line.Words)
  for($i=0; $i -le $tokens.Length-$words.Length; $i++) {
    $match = $true
    for($j=0; $j -lt $words.Length; $j++) {
      if($tokens[$i+$j].Text.Trim().ToLowerInvariant() -ne $words[$j]) { $match=$false; break }
    }
    if($match) {
      $a=$tokens[$i].BoundingRect; $b=$tokens[$i+$words.Length-1].BoundingRect
      $points+=@{x=[int](($a.X+$b.X+$b.Width)/2); y=[int](($a.Y+$b.Y+$b.Height)/2)}
    }
  }
}
if($points.Count -eq 1) { $points[0] | ConvertTo-Json -Compress } else { [Console]::WriteLine('null') }
