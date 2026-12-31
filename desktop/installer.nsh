!include "LogicLib.nsh"
!include "FileFunc.nsh"

!ifdef BUILD_UNINSTALLER
Var removeGwentConfiguration

LangString removeConfigurationPrompt 1033 "Also delete all Gwent Live settings and saved data?$\r$\n$\r$\nThis removes matches, calibration, imported card photos, voices and phone certificates. Choose No to keep them for a later installation."
!include "${__FILEDIR__}\locales\ru.nsh"
!include "${__FILEDIR__}\locales\pl.nsh"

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
  RMDir /r "${root}\Gwent Live"
!macroend

!macro customUnInstall
  ${IfNot} ${isUpdated}
    ${If} $removeGwentConfiguration == "1"
      SetShellVarContext current
      !insertmacro removeGwentProfiles "$APPDATA"
    ${EndIf}
  ${EndIf}
!macroend
