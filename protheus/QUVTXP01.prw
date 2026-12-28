#Include "TOTVS.ch"

/*/{Protheus.doc} QUVTXP01
Abre o painel Gestao VTEX pelo menu do Protheus.
O app gestao-vtex.app precisa estar compilado no RPO (FwCallApp procura pelo mesmo nome).
As telas chamam o backend do projeto gestao-vtex; esta funcao nao acessa a VTEX.
@type function
/*/
User Function QUVTXP01()
    FwCallApp("gestao-vtex")
Return
