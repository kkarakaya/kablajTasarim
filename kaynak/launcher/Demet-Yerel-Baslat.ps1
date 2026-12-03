# Demet yerel başlatıcı — yalnız bu bilgisayardan (127.0.0.1) erişilebilen küçük bir dosya sunucusu.
# Kurum tarayıcı politikası file:// açılışını engellediğinde kullanılır. Ağdan erişilemez; yönetici hakkı gerekmez.
# Kapatmak için bu pencereyi kapatın veya Ctrl+C.
param([int]$Port = 0, [switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$file = Join-Path $root 'Demet.html'
if (-not (Test-Path $file)) { Write-Host "Demet.html bulunamadı: $file"; Read-Host 'Çıkmak için Enter'; exit 1 }

$listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $Port)
$listener.Start()
$port = ($listener.LocalEndpoint).Port
$url = "http://127.0.0.1:$port/Demet.html"
Write-Host "Demet yerel olarak çalışıyor: $url"
Write-Host 'Yalnız bu bilgisayardan erişilebilir. Kapatmak için pencereyi kapatın.'
if (-not $NoBrowser) { Start-Process $url }

$types = @{ '.html' = 'text/html; charset=utf-8'; '.json' = 'application/json'; '.md' = 'text/plain; charset=utf-8'; '.txt' = 'text/plain; charset=utf-8' }
try {
  while ($true) {
    $client = $listener.AcceptTcpClient()
    try {
      $stream = $client.GetStream()
      $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::ASCII, $false, 4096, $true)
      $line = $reader.ReadLine()
      while ($reader.ReadLine()) { }   # başlıkları atla
      $path = '/Demet.html'
      if ($line -match '^GET (\S+) HTTP') { $path = [Uri]::UnescapeDataString(($Matches[1] -split '\?')[0]) }
      if ($path -eq '/') { $path = '/Demet.html' }
      $name = [IO.Path]::GetFileName($path)
      $target = Join-Path $root $name
      if ($name -and (Test-Path $target -PathType Leaf)) {
        $bytes = [IO.File]::ReadAllBytes($target)
        $ext = [IO.Path]::GetExtension($target).ToLower()
        $ct = $types[$ext]; if (-not $ct) { $ct = 'application/octet-stream' }
        $hdr = "HTTP/1.1 200 OK`r`nContent-Type: $ct`r`nContent-Length: $($bytes.Length)`r`nCache-Control: no-store`r`nX-Content-Type-Options: nosniff`r`nConnection: close`r`n`r`n"
      } else {
        $bytes = [Text.Encoding]::UTF8.GetBytes('Bulunamadı')
        $hdr = "HTTP/1.1 404 Not Found`r`nContent-Type: text/plain; charset=utf-8`r`nContent-Length: $($bytes.Length)`r`nConnection: close`r`n`r`n"
      }
      $h = [Text.Encoding]::ASCII.GetBytes($hdr)
      $stream.Write($h, 0, $h.Length)
      $stream.Write($bytes, 0, $bytes.Length)
      $stream.Flush()
    } catch { } finally { $client.Close() }
  }
} finally { $listener.Stop() }
