# OrbitDesk input injector. Reads one command per line from stdin and replays it
# with the Win32 SendInput API. Started (and restarted) by the host app only.
#
#   M <x> <y>              move to absolute physical screen coordinates
#   B <button> <1|0>       button down/up  (0=left 1=middle 2=right 3=x1 4=x2)
#   W <dy> <dx>            wheel (120 = one notch)
#   K <vk> <1|0> <ext>     virtual key down/up (ext=1 for extended keys)
#   U <codepoint>          type a unicode character
#   R                      release all modifiers (safety on disconnect)

$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class OrbitInput {
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort vk; public ushort scan; public uint flags; public uint time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public UNION u; }

  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint mapType);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr v);

  public static void Init() {
    try { if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) SetProcessDPIAware(); } catch { SetProcessDPIAware(); }
  }

  static void Send(INPUT i) { SendInput(1, new INPUT[] { i }, Marshal.SizeOf(typeof(INPUT))); }

  static INPUT Mouse(int dx, int dy, uint data, uint flags) {
    INPUT i = new INPUT(); i.type = 0;
    i.u.mi.dx = dx; i.u.mi.dy = dy; i.u.mi.mouseData = data; i.u.mi.dwFlags = flags;
    return i;
  }

  public static void Move(int x, int y) {
    int vx = GetSystemMetrics(76), vy = GetSystemMetrics(77), vw = GetSystemMetrics(78), vh = GetSystemMetrics(79);
    int nx = (int)Math.Round((x - vx) * 65535.0 / Math.Max(1, vw - 1));
    int ny = (int)Math.Round((y - vy) * 65535.0 / Math.Max(1, vh - 1));
    Send(Mouse(nx, ny, 0, 0x0001 | 0x8000 | 0x4000));
  }

  public static void Button(int b, bool down) {
    uint f; uint data = 0;
    switch (b) {
      case 0: f = down ? 0x0002u : 0x0004u; break;
      case 1: f = down ? 0x0020u : 0x0040u; break;
      case 2: f = down ? 0x0008u : 0x0010u; break;
      case 3: f = down ? 0x0080u : 0x0100u; data = 1; break;
      case 4: f = down ? 0x0080u : 0x0100u; data = 2; break;
      default: return;
    }
    Send(Mouse(0, 0, data, f));
  }

  public static void Wheel(int dy, int dx) {
    if (dy != 0) Send(Mouse(0, 0, unchecked((uint)dy), 0x0800));
    if (dx != 0) Send(Mouse(0, 0, unchecked((uint)dx), 0x1000));
  }

  public static void Key(ushort vk, bool down, bool ext) {
    INPUT i = new INPUT(); i.type = 1;
    i.u.ki.vk = vk; i.u.ki.scan = (ushort)MapVirtualKey(vk, 0);
    i.u.ki.flags = (ext ? 0x0001u : 0) | (down ? 0 : 0x0002u);
    Send(i);
  }

  public static void Unicode(int cp) {
    string s = char.ConvertFromUtf32(cp);
    foreach (char c in s) {
      INPUT d = new INPUT(); d.type = 1; d.u.ki.scan = c; d.u.ki.flags = 0x0004;
      INPUT u = new INPUT(); u.type = 1; u.u.ki.scan = c; u.u.ki.flags = 0x0004 | 0x0002;
      Send(d); Send(u);
    }
  }

  public static void ReleaseModifiers() {
    foreach (ushort vk in new ushort[] { 0xA0, 0xA1, 0xA2, 0xA3, 0xA4, 0xA5, 0x5B, 0x5C }) Key(vk, false, vk == 0xA3 || vk == 0xA5 || vk == 0x5B || vk == 0x5C);
    for (int b = 0; b < 3; b++) Button(b, false);
  }
}
'@

[OrbitInput]::Init()
[Console]::Out.WriteLine('READY')
[Console]::Out.Flush()

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $p = $line.Split(' ')
  try {
    switch ($p[0]) {
      'M' { [OrbitInput]::Move([int]$p[1], [int]$p[2]) }
      'B' { [OrbitInput]::Button([int]$p[1], $p[2] -eq '1') }
      'W' { [OrbitInput]::Wheel([int]$p[1], [int]$p[2]) }
      'K' { [OrbitInput]::Key([uint16]$p[1], $p[2] -eq '1', $p[3] -eq '1') }
      'U' { [OrbitInput]::Unicode([int]$p[1]) }
      'R' { [OrbitInput]::ReleaseModifiers() }
      'Q' { exit 0 }
    }
  } catch { }
}
