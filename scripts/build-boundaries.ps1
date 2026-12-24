# Builds v2/data/topo/<REGION>.json from PSA-derived TopoJSON (medres).
# Lazy loading means a player only downloads the region they open.
$ErrorActionPreference = "Stop"

$regions = [ordered]@{
    "I"     = 100000000
    "II"    = 200000000
    "III"   = 300000000
    "IV-A"  = 400000000
    "V"     = 500000000
    "VI"    = 600000000
    "VII"   = 700000000
    "VIII"  = 800000000
    "IX"    = 900000000
    "X"     = 1000000000
    "XI"    = 1100000000
    "XII"   = 1200000000
    "XIII"  = 1600000000
    "IV-B"  = 1700000000
    "BARMM" = 1900000000
    "CAR"   = 1400000000
    # Geometry supplement only: the Negros Island Region (2024) now owns
    # Negros Occidental/Oriental and Siquijor, which the study model keeps
    # under Regions VI and VII. geo.js merges them back by name.
    "XVIII" = 1800000000
}

$base = "https://raw.githubusercontent.com/faeldon/philippines-json-maps/master/latest/topojson/regions/medres"
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$outDir = Join-Path $root "v2\data\topo"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

foreach ($code in $regions.Keys) {
    $psgc = $regions[$code]
    $url = "$base/provdists-region-$psgc.topo.0.01.json"
    $out = Join-Path $outDir "$code.json"
    Write-Host "Fetching $code ..."
    $json = & curl.exe -s --fail --max-time 120 $url
    if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($json)) { throw "Download failed: $url" }
    $json | ConvertFrom-Json | Out-Null
    [System.IO.File]::WriteAllText($out, $json, [System.Text.UTF8Encoding]::new($false))
}
Write-Host "Wrote $((Get-ChildItem $outDir -File).Count) region files to $outDir"
