!include "LogicLib.nsh"
!include "FileFunc.nsh"

!ifdef BUILD_UNINSTALLER
Var removeGwentConfiguration

LangString removeConfigurationPrompt 1033 "Also delete all Gwent Live settings and saved data?$\r$\n$\r$\nThis removes matches, calibration, imported card photos, voices and phone certificates. Choose No to keep them for a later installation."
LangString removeConfigurationPrompt 1049 "Удалить также все настройки и сохранённые данные Gwent Live?$\r$\n$\r$\nБудут удалены партии, калибровка, загруженные эталоны, реплики и сертификаты телефонов. Выберите «Нет», чтобы сохранить их для следующей установки."

!endif

!macro customUnInit
  StrCpy $removeGwentConfiguration "0"
  ${IfNot} ${isUpdated}
    ${GetParameters} $R0
    ClearErrors
    ${GetOptions} $R0 "--delete-app-data" $R1
    ${IfNot} ${Errors}
      StrCpy $removeGwentConfiguration "1"
    ${Else}
      ClearErrors
      ${GetOptions} $R0 "/S" $R1
      ${If} ${Errors}
        MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "$(removeConfigurationPrompt)" IDNO keepGwentConfiguration
        StrCpy $removeGwentConfiguration "1"
        keepGwentConfiguration:
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

!macro removeGwentProfiles root
  RMDir /r "${root}\Gwent Tabletop Companion"
  RMDir /r "${root}\Gwent Live"
  RMDir /r "${root}\gwent-tabletop-companion"
!macroend

!macro customUnInstall
  ${IfNot} ${isUpdated}
    ${If} $removeGwentConfiguration == "1"
      SetShellVarContext current
      !insertmacro removeGwentProfiles "$APPDATA"
    ${EndIf}
  ${EndIf}
!macroend
