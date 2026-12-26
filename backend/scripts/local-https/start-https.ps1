#Requires -Version 5.1
param([switch]$SetupCertificate, [switch]$PipeCertificate)

$ErrorActionPreference = 'Stop'
if (!$SetupCertificate -and !$PipeCertificate) {
    Push-Location (Join-Path $PSScriptRoot '../../..')
    try {
        & pnpm --filter iqos-frontend exec vite dev --configLoader native
        exit $LASTEXITCODE
    } finally {
        Pop-Location
    }
}

if ($PipeCertificate -and ![Console]::IsOutputRedirected) {
    throw 'Certificate data is only available to the Vite startup process.'
}

$certificateName = 'IQOS Catalog localhost dev HTTPS'
$localDataDir = Join-Path $PSScriptRoot '../../data.local'
$thumbprintFile = Join-Path $localDataDir 'localhost-cert.txt'
$certificate = $null

if (Test-Path -LiteralPath $thumbprintFile -PathType Leaf) {
    $thumbprint = (Get-Content -Raw -LiteralPath $thumbprintFile).Trim()
    if ($thumbprint -notmatch '^[0-9A-F]{40}$') {
        throw 'Invalid localhost certificate thumbprint.'
    }
    $certificate = Get-Item -LiteralPath "Cert:\CurrentUser\My\$thumbprint" -ErrorAction SilentlyContinue
    if ($certificate -and ($certificate.Subject -ne 'CN=localhost' -or
        $certificate.Issuer -ne 'CN=localhost' -or $certificate.FriendlyName -ne $certificateName)) {
        throw 'The saved thumbprint is not the IQOS Catalog development certificate.'
    }
}

if ($SetupCertificate) {
    New-Item -ItemType Directory -Path $localDataDir -Force | Out-Null
    if (!$certificate -or $certificate.NotAfter -le (Get-Date)) {
        $certificate = New-SelfSignedCertificate -DnsName localhost -Type SSLServerAuthentication `
            -FriendlyName $certificateName -CertStoreLocation 'Cert:\CurrentUser\My' `
            -KeyAlgorithm RSA -KeyLength 2048 -HashAlgorithm SHA256 -KeyExportPolicy Exportable `
            -NotAfter (Get-Date).AddDays(30)
        Set-Content -LiteralPath $thumbprintFile -Value $certificate.Thumbprint
    }

    $publicCertificate = [Security.Cryptography.X509Certificates.X509Certificate2]::new(
        $certificate.RawData
    )
    $trustStore = [Security.Cryptography.X509Certificates.X509Store]::new('Root', 'CurrentUser')
    try {
        $trustStore.Open([Security.Cryptography.X509Certificates.OpenFlags]::ReadWrite)
        $trustStore.Add($publicCertificate)
    } finally {
        $trustStore.Dispose()
        $publicCertificate.Dispose()
    }
    Write-Output "Trusted localhost certificate. Expires $($certificate.NotAfter.ToString('yyyy-MM-dd'))."
    return
}

if (!$certificate -or !$certificate.HasPrivateKey -or $certificate.NotAfter -le (Get-Date)) {
    throw 'Set up the localhost certificate first with -SetupCertificate.'
}
if (!(Test-Path -LiteralPath "Cert:\CurrentUser\Root\$($certificate.Thumbprint)")) {
    throw 'The localhost certificate is not trusted by the current user.'
}

$exportDir = Join-Path $localDataDir ('tls-' + [Guid]::NewGuid().ToString('N'))
$exportFile = Join-Path $exportDir 'localhost.pfx'
$passwordBytes = [byte[]]::new(32)
$random = [Security.Cryptography.RandomNumberGenerator]::Create()
$securePassphrase = [Security.SecureString]::new()
$pfx = $null
New-Item -ItemType Directory -Path $exportDir | Out-Null
try {
    $random.GetBytes($passwordBytes)
    $passphrase = [Convert]::ToBase64String($passwordBytes)
    foreach ($character in $passphrase.ToCharArray()) {
        $securePassphrase.AppendChar($character)
    }
    $securePassphrase.MakeReadOnly()
    Export-PfxCertificate -Cert $certificate -FilePath $exportFile -Password $securePassphrase `
        -CryptoAlgorithmOption AES256_SHA256 -ChainOption EndEntityCertOnly -NoProperties -NoClobber | Out-Null
    $pfx = [IO.File]::ReadAllBytes($exportFile)
    $tls = ConvertTo-Json -Compress -InputObject @{
        pfx = [Convert]::ToBase64String($pfx)
        passphrase = $passphrase
    }
    [Console]::WriteLine($tls)
} finally {
    if ($pfx) {
        [Array]::Clear($pfx, 0, $pfx.Length)
    }
    $securePassphrase.Dispose()
    [Array]::Clear($passwordBytes, 0, $passwordBytes.Length)
    $random.Dispose()
    $certificate.Dispose()
    if (Test-Path -LiteralPath $exportFile -PathType Leaf) {
        Remove-Item -LiteralPath $exportFile
    }
    [IO.Directory]::Delete($exportDir)
}
