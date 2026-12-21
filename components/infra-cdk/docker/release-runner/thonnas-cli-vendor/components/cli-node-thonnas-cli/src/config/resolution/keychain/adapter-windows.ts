import { KeychainError, type KeychainAdapter } from './types';
import { runKeychainTool, type ToolRunner } from './run-tool';

// @intent Windows Credential Manager through Windows PowerShell and advapi32 (spike: phases/phase-3/changes/T-3.3.windows-adapter-spike.md).
// The script is passed with -EncodedCommand (it holds no secret); the encoded value travels only in the child's environment and is cleared by the script before use.

const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
if (-not ('ThonnasCred' -as [type])) {
Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices; using System.Text;
public static class ThonnasCred {
 [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public struct CREDENTIAL { public int Flags; public int Type; public string TargetName; public string Comment; public long LastWritten; public int CredentialBlobSize; public IntPtr CredentialBlob; public int Persist; public int AttributeCount; public IntPtr Attributes; public string TargetAlias; public string UserName; }
 [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool CredWrite(ref CREDENTIAL c, int f);
 [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool CredRead(string t, int type, int f, out IntPtr p);
 [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool CredEnumerate(string filter, int f, out int count, out IntPtr p);
 [DllImport("advapi32.dll")] static extern void CredFree(IntPtr p);
 [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool CredDelete(string t, int type, int f);
 static string Blob(CREDENTIAL c){ byte[] b=new byte[c.CredentialBlobSize]; Marshal.Copy(c.CredentialBlob,b,0,b.Length); return Encoding.UTF8.GetString(b); }
 public static int Set(string target, string val){ byte[] b=Encoding.UTF8.GetBytes(val); var c=new CREDENTIAL(); c.Type=1; c.TargetName=target; c.UserName="thonnas"; c.Persist=2; c.CredentialBlobSize=b.Length; c.CredentialBlob=Marshal.AllocHGlobal(b.Length); Marshal.Copy(b,0,c.CredentialBlob,b.Length); try{ return CredWrite(ref c,0) ? 0 : Marshal.GetLastWin32Error(); } finally { Marshal.FreeHGlobal(c.CredentialBlob);} }
 public static string Get(string target){ IntPtr p; if(!CredRead(target,1,0,out p)){ if(Marshal.GetLastWin32Error()==1168) return null; throw new Exception("read"); } try{ return Blob((CREDENTIAL)Marshal.PtrToStructure(p,typeof(CREDENTIAL))); } finally{ CredFree(p);} }
 public static void Del(string target){ CredDelete(target,1,0); }
 public static string[] All(string prefix){ int n; IntPtr p; if(!CredEnumerate(prefix+"*",0,out n,out p)){ if(Marshal.GetLastWin32Error()==1168) return new string[0]; throw new Exception("enumerate"); } try{ var r=new string[n]; for(int i=0;i<n;i++){ IntPtr q=Marshal.ReadIntPtr(p,i*IntPtr.Size); var c=(CREDENTIAL)Marshal.PtrToStructure(q,typeof(CREDENTIAL)); r[i]=c.TargetName.Substring(prefix.Length)+"\t"+Blob(c);} return r; } finally{ CredFree(p);} }
}
"@
}
try {
  $op = $env:THONNAS_KC_OP
  $service = $env:THONNAS_KC_SERVICE
  $account = $env:THONNAS_KC_ACCOUNT
  $value = $env:THONNAS_KC_VALUE
  Remove-Item Env:THONNAS_KC_VALUE -ErrorAction SilentlyContinue
  $target = $service + '|' + $account
  switch ($op) {
    'probe'  { exit 0 }
    'set'    { $rc = [ThonnasCred]::Set($target, $value); if ($rc -ne 0) { [Console]::Error.WriteLine('ERR:' + $rc); exit 4 }; exit 0 }
    'get'    { $v = [ThonnasCred]::Get($target); if ($v -eq $null) { exit 3 }; [Console]::Out.Write($v); exit 0 }
    'delete' { [ThonnasCred]::Del($target); exit 0 }
    'getall' { foreach ($l in [ThonnasCred]::All($service + '|')) { [Console]::Out.WriteLine($l) }; exit 0 }
    default  { [Console]::Error.WriteLine('ERR:op'); exit 4 }
  }
} catch {
  [Console]::Error.WriteLine('ERR:exception')
  exit 4
}
`;

const MAX_BLOB_BYTES = 2560;
const ENCODED_SCRIPT = Buffer.from(SCRIPT, 'utf16le').toString('base64');

export function createWindowsAdapter(run: ToolRunner = runKeychainTool): KeychainAdapter {
  const exec = (op: string, service: string, account: string, value?: string) =>
    run(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', ENCODED_SCRIPT],
      {
        env: {
          THONNAS_KC_OP: op,
          THONNAS_KC_SERVICE: service,
          THONNAS_KC_ACCOUNT: account,
          ...(value === undefined ? {} : { THONNAS_KC_VALUE: value }),
        },
      },
    );
  const fail = (what: string, code: number | null): KeychainError =>
    new KeychainError(
      'failed',
      `Windows Credential Manager ${what} failed (exit ${code ?? 'unknown'}).`,
      'Windows Credential Manager could not be reached. Make sure you are signed in to an interactive Windows session and that Windows PowerShell is available.',
    );
  return {
    id: 'windows-credential-manager',
    async isAvailable() {
      try {
        const r = await exec('probe', 'thonnas', 'probe');
        return r.code === 0
          ? { available: true }
          : { available: false, reason: 'Windows Credential Manager could not be reached through Windows PowerShell.' };
      } catch (e) {
        if (e instanceof KeychainError && e.kind === 'unavailable') {
          return { available: false, reason: 'Windows PowerShell (powershell.exe) was not found.' };
        }
        throw e;
      }
    },
    async get(service, account) {
      const r = await exec('get', service, account);
      if (r.code === 0) return r.stdout;
      if (r.code === 3) return undefined;
      throw fail('read', r.code);
    },
    async set(service, account, encoded) {
      // CRED_MAX_CREDENTIAL_BLOB_SIZE is 2560 bytes
      if (Buffer.byteLength(encoded, 'utf8') > MAX_BLOB_BYTES) {
        throw new KeychainError('failed', 'The secret is too large for Windows Credential Manager (about 1.8 KB limit).');
      }
      const r = await exec('set', service, account, encoded);
      if (r.code === 0) return;
      throw fail('write', r.code);
    },
    async delete(service, account) {
      const r = await exec('delete', service, account);
      if (r.code === 0) return;
      throw fail('delete', r.code);
    },
    async getAll(service) {
      const r = await exec('getall', service, '');
      if (r.code !== 0) throw fail('read', r.code);
      const out = new Map<string, string>();
      for (const line of r.stdout.split(/\r?\n/)) {
        const tab = line.indexOf('\t');
        if (tab > 0) out.set(line.slice(0, tab), line.slice(tab + 1));
      }
      return out;
    },
  };
}

