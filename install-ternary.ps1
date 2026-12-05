$ErrorActionPreference = 'Stop'
$dest = Join-Path $PSScriptRoot '.nexus\ternary'
$release = 'https://github.com/PrismML-Eng/llama.cpp/releases/download/prism-b12128-d7b2896/'
$base = 'https://huggingface.co/prism-ml/Ternary-Bonsai-2-9B-gguf/resolve/82265ccc78ddaac4700286a35e9badcc32376dd9/'
$adapter = 'https://huggingface.co/adriandj3/TernaryPilot-v2-Computer-Browser-Use-LoRA/resolve/a3e7c27213bef00ec36b38429f8ad46a86dbae77/'
$assets = @(
  @($release,'llama-prism-b12128-d7b2896-bin-win-cuda-12.4-x64.zip','14969ae6831abfc836295e8f4b8e09e686a063b559a8c974412001d9f5ce4f7f'),
  @($release,'cudart-llama-bin-win-cuda-12.4-x64.zip','8c79a9b226de4b3cacfd1f83d24f962d0773be79f1e7b75c6af4ded7e32ae1d6'),
  @($base,'Ternary-Bonsai-2-9B-PQ2_0-MTP-Q8_0.gguf','c79fcdfaf6b7bf47089b50dadcfd11f9ce7d3e96adf3bbefde7912e5ef69e22b'),
  @($base,'Ternary-Bonsai-2-9B-mmproj-Q8_0.gguf','e0cb6f6988cea323ef798cd77d019bbb819af75582f034eaab0e7232314953db'),
  @($adapter,'TernaryPilot-v2-Ternary-Bonsai-2-9B-LoRA-F16.gguf','fedb5f7d7b3803165456558873d37643ce24efaefb0a263ca428092de7adad0b')
)
New-Item -ItemType Directory -Path $dest -Force | Out-Null
foreach ($asset in $assets) {
  $uri = $asset[0] + $asset[1]
  $file = Join-Path $dest $asset[1]
  if (!(Test-Path -LiteralPath $file) -or (Get-FileHash -LiteralPath $file).Hash -ne $asset[2]) {
    $partial = $file + '.partial'
    Write-Output ('Downloading ' + $asset[1])
    & curl.exe --fail --location --silent --show-error --retry 2 --continue-at - --output $partial $uri
    if ($LASTEXITCODE -ne 0) { throw "Download failed. Run the installer again to resume." }
    if ((Get-FileHash -LiteralPath $partial -Algorithm SHA256).Hash -ne $asset[2]) {
      Remove-Item -LiteralPath $partial
      throw "Download checksum mismatch."
    }
    Move-Item -LiteralPath $partial -Destination $file -Force
  }
  if ($file.EndsWith('.zip')) { Expand-Archive -LiteralPath $file -DestinationPath (Join-Path $dest 'runtime') -Force }
}
Write-Output 'Visual locator installed. Open Workbench > Computer use to load it.'
