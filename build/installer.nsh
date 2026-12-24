; The PATH edit goes through PowerShell rather than raw registry writes. The
; user PATH is REG_EXPAND_SZ, it has a length limit worth respecting, and
; SetEnvironmentVariable broadcasts the change so a shell opened afterwards
; sees it. Hand-rolling that in NSIS is a well known way to eat somebody's PATH.
;
; PATH gets $INSTDIR\bin, not $INSTDIR. conn.exe and conn.cmd cannot share
; a PATH directory: default PATHEXT puts .EXE before .CMD, so bare `conn`
; would launch the GUI.

!macro connRunPS Script
  InitPluginsDir
  FileOpen $9 "$PLUGINSDIR\conn-path.ps1" w
  FileWrite $9 "${Script}"
  FileClose $9
  ; By full path: a bare name is looked for beside the installer first, which is
  ; the Downloads folder.
  nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\conn-path.ps1"'
  Pop $9
!macroend

; The two halves of the edit: everybody else's PATH entries, then ours if wanted.
!define CONN_PATH_KEPT "$$dir = '$INSTDIR'; $$bin = '$INSTDIR\bin'; $$p = [Environment]::GetEnvironmentVariable('Path','User'); if ($$null -eq $$p) { $$p = '' }; $$kept = @($$p -split ';' | Where-Object { $$_ -and $$_ -ne $$dir -and $$_ -ne $$bin })"
!define CONN_PATH_SAVE "[Environment]::SetEnvironmentVariable('Path', ($$kept -join ';'), 'User')"

; What the person chose in the installer window (setup/windows/Computer.cs).
; Read on every install, so an update does not put back what they turned off.
; Not there means yes.
!define CONN_CHOICES "Software\Conn Setup"

!macro customInstall
  Delete "$INSTDIR\conn.cmd"
  Push $0

  ReadRegDWORD $0 HKCU "${CONN_CHOICES}" "NoCommand"
  ${If} $0 == 1
    !insertmacro connRunPS "${CONN_PATH_KEPT}; ${CONN_PATH_SAVE}"
  ${Else}
    !insertmacro connRunPS "${CONN_PATH_KEPT}; $$kept += $$bin; ${CONN_PATH_SAVE}"
  ${EndIf}

  ReadRegDWORD $0 HKCU "${CONN_CHOICES}" "NoMenu"
  ${If} $0 == 1
    !insertmacro connRemoveMenu
  ${Else}
    ; %V is the folder in both cases; %1 is not, for the background verb.
    WriteRegStr HKCU "Software\Classes\Directory\shell\Conn" "" "Open with Conn"
    WriteRegStr HKCU "Software\Classes\Directory\shell\Conn" "Icon" "$INSTDIR\conn.exe"
    WriteRegStr HKCU "Software\Classes\Directory\shell\Conn\command" "" '"$INSTDIR\conn.exe" "%V"'
    WriteRegStr HKCU "Software\Classes\Directory\Background\shell\Conn" "" "Open with Conn"
    WriteRegStr HKCU "Software\Classes\Directory\Background\shell\Conn" "Icon" "$INSTDIR\conn.exe"
    WriteRegStr HKCU "Software\Classes\Directory\Background\shell\Conn\command" "" '"$INSTDIR\conn.exe" "%V"'
  ${EndIf}

  Pop $0
  ClearErrors
!macroend

!macro connRemoveMenu
  DeleteRegKey HKCU "Software\Classes\Directory\shell\Conn"
  DeleteRegKey HKCU "Software\Classes\Directory\Background\shell\Conn"
!macroend

!macro customUnInstall
  !insertmacro connRunPS "${CONN_PATH_KEPT}; ${CONN_PATH_SAVE}"
  !insertmacro connRemoveMenu

  ; An update runs this too, always with /KEEP_APP_DATA, and the choices have
  ; to outlive that one.
  Push $0
  Push $1
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/KEEP_APP_DATA" $1
  ${If} ${Errors}
    DeleteRegKey HKCU "${CONN_CHOICES}"
  ${EndIf}
  Pop $1
  Pop $0
  ClearErrors
!macroend
