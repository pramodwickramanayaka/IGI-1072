Unicode true
!include MUI2.nsh
!include FileFunc.nsh
!define NAME "IGI 1072"
; makensis -DVER=1.2.0 -DOUT=<folder that holds IGI-1072.exe> setup.nsi
!ifndef VER
  !define VER "1.2.0"
!endif
!ifndef OUT
  !define OUT "../dist"
!endif
!ifdef NSIS_WIN32_MAKENSIS
  !define S "\"
!else
  !define S "/"
!endif
!define EXE "IGI-1072.exe"
!define UNKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\IGI1072"

Name "${NAME}"
OutFile "${OUT}${S}IGI-1072-Setup-${VER}.exe"
InstallDir "$LOCALAPPDATA\Programs\IGI 1072"
InstallDirRegKey HKCU "Software\VYROX\IGI 1072" "Path"
RequestExecutionLevel user      ; installs for this Windows user only, so no administrator prompt
SetCompressor /SOLID lzma
ManifestDPIAware true
BrandingText "VYROX Team"

VIProductVersion "${VER}.0"
VIAddVersionKey "ProductName" "${NAME}"
VIAddVersionKey "CompanyName" "VYROX Team"
VIAddVersionKey "FileDescription" "${NAME} Setup"
VIAddVersionKey "FileVersion" "${VER}"
VIAddVersionKey "ProductVersion" "${VER}"
VIAddVersionKey "LegalCopyright" "VYROX Team"

!define MUI_ICON "../src-tauri/icons/icon.ico"
!define MUI_UNICON "../src-tauri/icons/icon.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "side.bmp"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "side.bmp"
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Start IGI 1072"
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

!macro StopApp
  nsExec::Exec 'taskkill /F /IM ${EXE}'
  Pop $0
  Sleep 600
!macroend

Section "Install"
  !insertmacro StopApp
  ${If} ${FileExists} "$INSTDIR\${EXE}"
    StrCpy $9 "old"
  ${EndIf}
  SetOutPath "$INSTDIR"
  File "${OUT}${S}${EXE}"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\IGI 1072.lnk" "$INSTDIR\${EXE}"
  ; An update does not bring back a desktop icon that the player removed.
  ${If} ${FileExists} "$DESKTOP\IGI 1072.lnk"
  ${OrIf} $9 != "old"
    CreateShortcut "$DESKTOP\IGI 1072.lnk" "$INSTDIR\${EXE}"
  ${EndIf}
  WriteRegStr HKCU "Software\VYROX\IGI 1072" "Path" "$INSTDIR"
  WriteRegStr HKCU "${UNKEY}" "DisplayName" "${NAME}"
  WriteRegStr HKCU "${UNKEY}" "DisplayVersion" "${VER}"
  WriteRegStr HKCU "${UNKEY}" "Publisher" "VYROX Team"
  WriteRegStr HKCU "${UNKEY}" "DisplayIcon" "$INSTDIR\${EXE}"
  WriteRegStr HKCU "${UNKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNKEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNKEY}" "NoRepair" 1
  WriteRegDWORD HKCU "${UNKEY}" "EstimatedSize" 6200
  ; An update that the app started opens the app again, in the tray if that is where it was.
  ${GetParameters} $1
  ClearErrors
  ${GetOptions} $1 "/UPDATE" $2
  ${IfNot} ${Errors}
    ClearErrors
    ${GetOptions} $1 "/HIDDEN" $2
    ${If} ${Errors}
      Exec '"$INSTDIR\${EXE}"'
    ${Else}
      Exec '"$INSTDIR\${EXE}" --hidden'
    ${EndIf}
  ${EndIf}
SectionEnd

Section "Uninstall"
  !insertmacro StopApp
  Delete "$INSTDIR\${EXE}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  Delete "$SMPROGRAMS\IGI 1072.lnk"
  Delete "$DESKTOP\IGI 1072.lnk"
  DeleteRegKey HKCU "${UNKEY}"
  DeleteRegKey HKCU "Software\VYROX\IGI 1072"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "IGI 1072"
  ; Settings and WebView2 data belong only to this app
  RMDir /r "$LOCALAPPDATA\com.vyrox.igi1072"
  RMDir /r "$LOCALAPPDATA\VYROX\IGI-1072"
  RMDir "$LOCALAPPDATA\VYROX"
SectionEnd
