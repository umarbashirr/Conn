# Installs the Store package on a throwaway Windows machine (a GitHub runner),
# opens it the way the Start menu does and checks what a package changes: where
# files written from Conn's terminal land, the `conn` command, and updates.
#   pwsh setup/store/check.ps1 <package.appx> <folder for screenshots>
param([Parameter(Mandatory)][string]$Package, [Parameter(Mandatory)][string]$Shots)
$ErrorActionPreference = 'Stop'
if (-not $env:CI) { throw 'This trusts a certificate and installs a package. Run it on a throwaway machine.' }

$kit = Get-ChildItem 'C:\Program Files (x86)\Windows Kits\10\bin\*\x64\signtool.exe' | Sort-Object FullName | Select-Object -Last 1
$cert = New-SelfSignedCertificate -Type Custom -Subject 'CN=Conn Test' -KeyUsage DigitalSignature -CertStoreLocation 'Cert:\CurrentUser\My' `
  -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}')
$file = Join-Path $env:RUNNER_TEMP 'conn-test.cer'
Export-Certificate -Cert $cert -FilePath $file | Out-Null
Import-Certificate -FilePath $file -CertStoreLocation 'Cert:\LocalMachine\TrustedPeople' | Out-Null
& $kit.FullName sign /fd SHA256 /sha1 $cert.Thumbprint $Package
if ($LASTEXITCODE) { throw 'signtool failed' }
Add-AppxPackage -Path $Package
$installed = Get-AppxPackage -Name 'Conn.Test'
Write-Output "installed $($installed.PackageFullName)"

# Start menu launches go through this, and it is the one that takes arguments.
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
[ComImport, Guid("2e941141-7f97-4756-ba1d-9decde894a3d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IApplicationActivationManager {
  int ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string id, [MarshalAs(UnmanagedType.LPWStr)] string arguments, int options, out uint pid);
}
[ComImport, Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C")]
public class ApplicationActivationManager { }
public static class Start {
  public static uint App(string id, string arguments) {
    uint pid;
    Marshal.ThrowExceptionForHR(((IApplicationActivationManager)new ApplicationActivationManager()).ActivateApplication(id, arguments, 0, out pid));
    return pid;
  }
}
'@
node "$PSScriptRoot/check.mjs" seed
$id = [Start]::App("$($installed.PackageFamilyName)!Conn", '--remote-debugging-port=9333')
Write-Output "started $id"
node "$PSScriptRoot/check.mjs" run $Shots
exit $LASTEXITCODE
