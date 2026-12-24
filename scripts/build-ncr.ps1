# Builds v2/data/ncr-cities.geo.json from geoBoundaries PHL ADM3 (CC-BY 4.0).
# Non-Manila cities: name match + bbox centre inside the NCR frame.
# Manila: every ADM3 feature centred inside the legacy City of Manila ring
# (its districts tile the city), merged under the single study name "Manila".
$ErrorActionPreference = "Stop"

$v2 = Split-Path -Parent $PSScriptRoot
$outFile = Join-Path $v2 "data\ncr-cities.geo.json"
$adm3Path = Join-Path $env:TEMP "ph-adm3.geojson"
$enc = [System.Text.UTF8Encoding]::new($false)

if (-not (Test-Path $adm3Path)) {
    $url = "https://www.geoboundaries.org/data/snapshots/1c423398df24ddf6e730b116567d2181c9782778d0459c3f3b76ca2f9f12b6bc/gbOpen/PHL/ADM3/geoBoundaries-PHL-ADM3_simplified.geojson"
    curl.exe -sL --fail --max-time 300 -o $adm3Path $url
    if ($LASTEXITCODE -ne 0) { throw "ADM3 download failed" }
}

function Norm([string]$s) {
    if ([string]::IsNullOrWhiteSpace($s)) { return "" }
    $d = $s.Normalize([System.Text.NormalizationForm]::FormD)
    $sb = [System.Text.StringBuilder]::new()
    foreach ($ch in $d.ToCharArray()) {
        if ([System.Globalization.CharUnicodeInfo]::GetUnicodeCategory($ch) -ne [System.Globalization.UnicodeCategory]::NonSpacingMark) {
            [void]$sb.Append($ch)
        }
    }
    $n = $sb.ToString().ToLower()
    $n = $n -replace '^city of ', '' -replace ' city$', ''
    $n = $n -replace '[^a-z0-9]+', ' '
    return (($n -replace '\s+', ' ').Trim())
}

$script:bbMinX = 0.0; $script:bbMinY = 0.0; $script:bbMaxX = 0.0; $script:bbMaxY = 0.0; $script:bbSeen = $false
function Walk-BBox($node) {
    if ($node -is [System.Array] -and $node.Count -ge 2 -and ($node[0] -isnot [System.Array])) {
        $x = [double]$node[0]; $y = [double]$node[1]
        if (-not $script:bbSeen) { $script:bbMinX = $x; $script:bbMaxX = $x; $script:bbMinY = $y; $script:bbMaxY = $y; $script:bbSeen = $true }
        else {
            if ($x -lt $script:bbMinX) { $script:bbMinX = $x }
            if ($x -gt $script:bbMaxX) { $script:bbMaxX = $x }
            if ($y -lt $script:bbMinY) { $script:bbMinY = $y }
            if ($y -gt $script:bbMaxY) { $script:bbMaxY = $y }
        }
        return
    }
    foreach ($child in $node) { Walk-BBox $child }
}
function Get-Center($geom) {
    $script:bbSeen = $false
    Walk-BBox $geom.coordinates
    return @{ x = (($script:bbMinX + $script:bbMaxX) / 2.0); y = (($script:bbMinY + $script:bbMaxY) / 2.0) }
}
function In-Ring([double]$x, [double]$y, $ring) {
    $inside = $false
    $j = $ring.Count - 1
    for ($i = 0; $i -lt $ring.Count; $i++) {
        $xi = [double]$ring[$i][0]; $yi = [double]$ring[$i][1]
        $xj = [double]$ring[$j][0]; $yj = [double]$ring[$j][1]
        if ((($yi -gt $y) -ne ($yj -gt $y)) -and ($x -lt (($xj - $xi) * ($y - $yi) / ($yj - $yi) + $xi))) { $inside = -not $inside }
        $j = $i
    }
    return $inside
}

# ---- Ramer-Douglas-Peucker (same as build-detail.ps1) -----------------------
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

# ---- Manila union: cancel shared edges of the district features ----------
function Key-Pt($p) {
    return [string]::Format([System.Globalization.CultureInfo]::InvariantCulture, "{0:F4},{1:F4}", [double]$p[0], [double]$p[1])
}
function Build-ManilaUnion($geoms) {
    # Directed edge counts. Shared district borders appear in both directions
    # and cancel; what remains is the outer city boundary.
    $dir = @{}
    $pts = @{}
    foreach ($g in $geoms) {
        $polys = if ($g.type -eq "Polygon") { @($g.coordinates) } else { $g.coordinates }
        foreach ($poly in $polys) {
            foreach ($ring in $poly) {
                for ($i = 0; $i -lt $ring.Count - 1; $i++) {
                    $a = $ring[$i]; $b = $ring[$i + 1]
                    $ka = Key-Pt $a; $kb = Key-Pt $b
                    if ($ka -eq $kb) { continue }
                    $k = "$ka>$kb"
                    if ($dir.ContainsKey($k)) { $dir[$k]++ } else { $dir[$k] = 1 }
                    $pts[$ka] = @([double]$a[0], [double]$a[1])
                    $pts[$kb] = @([double]$b[0], [double]$b[1])
                }
            }
        }
    }
    $edges = New-Object System.Collections.Generic.List[object]
    $adj = @{}
    foreach ($k in $dir.Keys) {
        $parts = $k.Split('>')
        $rev = "$($parts[1])>$($parts[0])"
        $revCount = if ($dir.ContainsKey($rev)) { $dir[$rev] } else { 0 }
        if ($dir[$k] -gt $revCount) {
            for ($c = 0; $c -lt ($dir[$k] - $revCount); $c++) {
                $idx = $edges.Count
                $edges.Add(@{ a = $pts[$parts[0]]; b = $pts[$parts[1]]; ka = $parts[0]; kb = $parts[1]; used = $false })
                if (-not $adj.ContainsKey($parts[0])) { $adj[$parts[0]] = New-Object System.Collections.Generic.List[int] }
                $adj[$parts[0]].Add($idx)
            }
        }
    }
    if ($edges.Count -eq 0) { return $null }
    $loops = New-Object System.Collections.Generic.List[object]
    for ($s = 0; $s -lt $edges.Count; $s++) {
        if ($edges[$s].used) { continue }
        $loop = New-Object System.Collections.Generic.List[object]
        $cur = $edges[$s]; $cur.used = $true
        $loop.Add($cur.a)
        $startKey = $cur.ka
        $closed = $false
        while ($true) {
            $loop.Add($cur.b)
            if ($cur.kb -eq $startKey) { $closed = $true; break }
            $nextIdx = -1
            if ($adj.ContainsKey($cur.kb)) {
                foreach ($cand in $adj[$cur.kb]) { if (-not $edges[$cand].used) { $nextIdx = $cand; break } }
            }
            if ($nextIdx -lt 0) { break }
            $cur = $edges[$nextIdx]; $cur.used = $true
        }
        if ($closed -and $loop.Count -ge 4) { $loops.Add($loop.ToArray()) }
    }
    if ($loops.Count -eq 0) { return $null }
    return $loops.ToArray()
}

# ---- load sources ------------------------------------------------------------
$adm3 = ([System.IO.File]::ReadAllText($adm3Path, $enc) | ConvertFrom-Json)
# The Manila ring must come from the ORIGINAL legacy file: after the first run
# the output file itself contains the new Manila feature, and using it as the
# ring would match only one district.
$legacyPath = Join-Path $v2 "data\ncr-cities.geo.json.legacy-backup.json"
if (-not (Test-Path $legacyPath)) { $legacyPath = $outFile }
$legacy = ([System.IO.File]::ReadAllText($legacyPath, $enc) | ConvertFrom-Json)
$manilaLegacy = $legacy.features | Where-Object { $_.properties.adm2_en -eq 'Manila' } | Select-Object -First 1
if (-not $manilaLegacy) { throw "Legacy Manila polygon not found in current ncr file" }
$manilaRing = $manilaLegacy.geometry.coordinates[0]

$nNcrMinX = 120.88; $nNcrMaxX = 121.20; $nNcrMinY = 14.33; $nNcrMaxY = 14.83

$targets = @('Manila','Quezon City','Caloocan','Las Pinas','Makati','Malabon','Mandaluyong','Marikina','Muntinlupa','Navotas','Paranaque','Pasay','Pasig','San Juan','Taguig','Valenzuela','Pateros')
$display = @{}
$display['Las Pinas'] = "Las Pi" + [char]0x00F1 + "as"
$display['Paranaque'] = "Para" + [char]0x00F1 + "aque"

$feats = New-Object System.Collections.Generic.List[object]
$missing = New-Object System.Collections.Generic.List[string]

foreach ($target in $targets) {
    $label = if ($display.ContainsKey($target)) { $display[$target] } else { $target }
    $matched = New-Object System.Collections.Generic.List[object]
    foreach ($f in $adm3.features) {
        if (-not $f.geometry) { continue }
        $c = Get-Center $f.geometry
        $hit = $false
        if ($target -eq 'Manila') {
            $hit = In-Ring $c.x $c.y $manilaRing
        } else {
            $inFrame = ($c.x -ge $nNcrMinX -and $c.x -le $nNcrMaxX -and $c.y -ge $nNcrMinY -and $c.y -le $nNcrMaxY)
            $hit = $inFrame -and ((Norm $f.properties.shapeName) -eq (Norm $target))
        }
        if ($hit) { $matched.Add($f) }
    }
    Write-Host ("{0}: {1} ADM3 feature(s)" -f $label, $matched.Count)
    if ($matched.Count -eq 0) { $missing.Add($target); continue }
    if ($target -eq 'Manila') {
        $loops = Build-ManilaUnion @($matched | ForEach-Object { $_.geometry })
        # Union stitching dropped chunks of the city (hit-tests missed whole
        # districts), so Manila is kept as its complete per-district features,
        # all named "Manila". Re-enable only with a verified union.
        if ($false -and $loops) {
            $polys = New-Object System.Collections.Generic.List[object]
            foreach ($loop in $loops) {
                $open = @($loop[0..($loop.Count - 2)])
                $simple = Simplify-Ring $open 0.0005
                $ringPts = New-Object System.Collections.Generic.List[object]
                foreach ($p in $simple) { $ringPts.Add((Round-Pt $p)) }
                $ringPts.Add((Round-Pt $simple[0]))
                # Explicit object[] wrapper: passing @(...) straight to .Add()
                # unrolls the single ring and breaks the MultiPolygon nesting.
                $one = New-Object object[] 1
                $one[0] = $ringPts.ToArray()
                $polys.Add($one)
            }
            $feats.Add([ordered]@{
                type = "Feature"
                properties = [ordered]@{ name = $label; adm2_en = $label }
                geometry = [ordered]@{ type = "MultiPolygon"; coordinates = $polys.ToArray() }
            })
            Write-Host ("  -> merged into 1 Manila feature ({0} outer loop(s))" -f $polys.Count)
            continue
        }
        Write-Host "  -> union failed, keeping per-district features"
    }
    foreach ($f in $matched) {
        $depth = if ($f.geometry.type -eq "Polygon") { 1 } else { 2 }
        $coords = Simplify-Coords $f.geometry.coordinates 0.0005 $depth
        $feats.Add([ordered]@{
            type = "Feature"
            properties = [ordered]@{ name = $label; adm2_en = $label }
            geometry = [ordered]@{ type = $f.geometry.type; coordinates = $coords }
        })
    }
}

if ($missing.Count -gt 0) { throw ("No ADM3 match for: " + ($missing -join ', ') + " -- output NOT written") }

$fc = [ordered]@{ type = "FeatureCollection"; features = $feats }
$json = ConvertTo-Json -InputObject $fc -Depth 30 -Compress
[System.IO.File]::WriteAllText($outFile, $json, $enc)
Write-Host ("Wrote {0} ({1:N0} KB, {2} features)" -f $outFile, ((Get-Item $outFile).Length / 1KB), $feats.Count)
