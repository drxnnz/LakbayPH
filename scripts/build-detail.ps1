# Builds v2/data/detail/<REGION>.json from geoBoundaries PHL ADM2 (CC-BY 4.0).
# Province polygons are matched to the study model by name, simplified with
# Ramer-Douglas-Peucker and stored as plain GeoJSON (no API key, no Leaflet).
$ErrorActionPreference = "Stop"

$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$source = Join-Path $env:TEMP "ph-adm2.geojson"
$outDir = Join-Path $root "v2\data\detail"
$dataJs = Join-Path $root "v2\js\data.js"

if (-not (Test-Path $source)) { throw "Missing $source - download geoBoundaries-PHL-ADM2_simplified.geojson first." }
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

# ---- study model: region -> province names ---------------------------------
$regions = [ordered]@{}
$current = $null
foreach ($line in Get-Content $dataJs) {
    if ($line -match '^  "([^"]+)": \{') { $current = $Matches[1]; $regions[$current] = New-Object System.Collections.Generic.List[string] }
    elseif ($current -and $line -match '\{ p: "([^"]+)"') { $regions[$current].Add($Matches[1]) }
}

# ---- normalize names --------------------------------------------------------
function Normalize([string]$name) {
    $n = $name.ToLower() -replace '[^a-z0-9]+', ' '
    return ($n -replace '\bsta\b', 'santa' -replace '\bsto\b', 'santo').Trim()
}
$alias = @{ "compostela valley" = "davao de oro"; "davao de oro" = "compostela valley" }

$gj = Get-Content $source -Raw | ConvertFrom-Json
$byName = @{}
foreach ($f in $gj.features) {
    $n = Normalize $f.properties.shapeName
    if (-not $byName.ContainsKey($n)) { $byName[$n] = $f }
}

# ---- Ramer-Douglas-Peucker ----------------------------------------------
function Get-SqSegDist($p, $a, $b) {
    $dx = $b[0] - $a[0]; $dy = $b[1] - $a[1]
    if ($dx -eq 0 -and $dy -eq 0) { return ([Math]::Pow($p[0]-$a[0],2) + [Math]::Pow($p[1]-$a[1],2)) }
    $t = (($p[0]-$a[0])*$dx + ($p[1]-$a[1])*$dy) / ($dx*$dx + $dy*$dy)
    if ($t -lt 0) { $t = 0 } elseif ($t -gt 1) { $t = 1 }
    $x = $a[0] + $t*$dx; $y = $a[1] + $t*$dy
    return ([Math]::Pow($p[0]-$x,2) + [Math]::Pow($p[1]-$y,2))
}
function Simplify-Ring($pts, [double]$tol) {
    if ($pts.Count -le 3) { return $pts }
    $tolSq = $tol * $tol
    $keep = [bool[]]::new($pts.Count)
    $keep[0] = $true; $keep[$pts.Count - 1] = $true
    $stack = New-Object System.Collections.Stack
    $stack.Push(@(0, ($pts.Count - 1)))
    while ($stack.Count -gt 0) {
        $range = $stack.Pop(); $first = $range[0]; $last = $range[1]
        $maxSq = 0.0; $idx = -1
        for ($i = $first + 1; $i -lt $last; $i++) {
            $d = Get-SqSegDist $pts[$i] $pts[$first] $pts[$last]
            if ($d -gt $maxSq) { $maxSq = $d; $idx = $i }
        }
        if ($maxSq -gt $tolSq -and $idx -gt 0) {
            $keep[$idx] = $true
            $stack.Push(@($idx, $last)); $stack.Push(@($first, $idx))
        }
    }
    $out = New-Object System.Collections.Generic.List[object]
    for ($i = 0; $i -lt $pts.Count; $i++) { if ($keep[$i]) { $out.Add($pts[$i]) } }
    return $out.ToArray()
}
function Round-Pt($p) { return ,@([Math]::Round([double]$p[0], 5), [Math]::Round([double]$p[1], 5)) }
function Simplify-Coords($coords, [double]$tol, [int]$depth) {
    if ($depth -eq 0) {
        # ring
        $open = @($coords[0..($coords.Count - 2)])
        $simple = Simplify-Ring $open $tol
        $list = New-Object System.Collections.Generic.List[object]
        foreach ($p in $simple) { $list.Add((Round-Pt $p)) }
        $list.Add((Round-Pt $simple[0]))
        return ,$list.ToArray()
    }
    $result = New-Object System.Collections.Generic.List[object]
    foreach ($child in $coords) { $result.Add((Simplify-Coords $child $tol ($depth - 1))) }
    return ,$result.ToArray()
}

$stats = @{}
$unmatched = New-Object System.Collections.Generic.List[string]
foreach ($code in $regions.Keys) {
    if ($code -eq "NCR") { continue }  # NCR uses the 17-city file
    $features = New-Object System.Collections.Generic.List[object]
    foreach ($province in $regions[$code]) {
        $key = Normalize $province
        if ($alias.ContainsKey($key)) { $key = $alias[$key] }
        $f = $byName[$key]
        if (-not $f) { $unmatched.Add("$code : $province"); continue }
        $depth = if ($f.geometry.type -eq "Polygon") { 1 } else { 2 }
        $coords = Simplify-Coords $f.geometry.coordinates 0.0012 $depth
        $features.Add([ordered]@{
            type = "Feature"
            properties = [ordered]@{ name = $province }
            geometry = [ordered]@{ type = $f.geometry.type; coordinates = $coords }
        })
    }
    $json = ConvertTo-Json -InputObject ([ordered]@{ type = "FeatureCollection"; features = $features }) -Depth 30 -Compress
    $out = Join-Path $outDir "$code.json"
    [System.IO.File]::WriteAllText($out, $json, [System.Text.UTF8Encoding]::new($false))
    $stats[$code] = "{0} features, {1:N0} KB" -f $features.Count, ((Get-Item $out).Length / 1KB)
}
$stats.GetEnumerator() | Sort-Object Name | ForEach-Object { "{0}: {1}" -f $_.Key, $_.Value }
"--- unmatched (need PSA fallback):"
$unmatched
"total KB: {0:N0}" -f (((Get-ChildItem $outDir).Length | Measure-Object -Sum).Sum / 1KB)
