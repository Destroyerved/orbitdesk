; Until version 1.6 there was a second app, only to open other computers. This one does that too now,
; so it takes the old one's place. It has to go first: both have a shortcut with the same name.
!macro customInit
  Push $0
  ReadRegStr $0 HKCU "Software\ce7724bc-4b12-5145-b166-0c7d06356afe" InstallLocation
  ${If} $0 != ""
  ${AndIf} ${FileExists} "$0\Uninstall OrbitDesk.exe"
    ExecWait '"$0\Uninstall OrbitDesk.exe" /S /currentuser _?=$0'
    Delete "$0\Uninstall OrbitDesk.exe" ; it can't remove itself while the installer waits for it
    RMDir "$0"
  ${EndIf}
  Pop $0
!macroend
