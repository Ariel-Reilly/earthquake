param(
    [Parameter(Position = 0)]
    [ValidateSet('green', 'reset', 'blue', 'yellow', 'orange', 'red', 'status', 'health')]
    [string]$State = 'status',
    [string]$HostIp = '192.168.43.5',
    [int]$Port = 8090,
    [int]$TimeoutSec = 125
)

$ErrorActionPreference = 'Stop'

if ($State -in @('status', 'health')) {
    $uri = "http://${HostIp}:${Port}/${State}"
} else {
    $uri = "http://${HostIp}:${Port}/state/${State}"
}

try {
    $resp = Invoke-RestMethod -Uri $uri -Method Get -TimeoutSec $TimeoutSec
    $resp | ConvertTo-Json -Depth 8
    if ($resp -and $resp.ok -eq $false) {
        exit 2
    }
} catch {
    Write-Error "调用 ${uri} 失败：$($_.Exception.Message)"
    exit 1
}