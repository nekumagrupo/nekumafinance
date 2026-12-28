# Nossa Casa AI Board — integração Nekuma (preview)

Status: desenvolvimento isolado. **Não aplicar o SQL em produção nem ligar esta função ao build principal antes de testar no staging.**

## Fluxo

1. No iPad, a Board gera um segredo aleatório de 256 bits e seu hash SHA-256 (`board-client.mjs`). Exibe apenas o hash como código de conexão. O segredo fica no dispositivo. Nunca compartilhar senha ou sessão de login do Nekuma.
2. No Nekuma, a pessoa entra na própria conta e abre Ajustes > Nossa Casa AI Board (build de preview). Seleciona a empresa cadastrada, cola o código e autoriza por 30 dias. A opção de compartilhar escala é independente.
3. Junior autoriza escala + salário; a esposa autoriza somente salário, com um segundo código da Board. Não usar a conta do titular para autorizar a renda de outro membro; cada membro deve autorizar a própria fonte.
4. A Board consulta exclusivamente a RPC `casa_board_read` com o respectivo segredo via POST. O retorno é nulo para código não autorizado, revogado, expirado, empresa apagada ou usuário que deixou a família. Nunca registrar o segredo ou o corpo da requisição em logs.
5. O bridge do Nekuma republica a projeção de uma fonte autorizada ao abrir/usar o app após a sincronização, sem requerer PC ligado. Não é uma computação automática em servidor: se nenhum cliente Nekuma atualizado publicar após uma alteração remota, `stale` é verdadeiro. A UI da Board deverá indicar a última atualização, não apresentar dado antigo como atual e remover os dados em caso de vínculo revogado/expirado.
6. Para folga forçada, usar os apontamentos do Nekuma como fonte única; a Board poderá oferecer atalho para o cadastro de folga, mas **não** escrever com o token de leitura.

## Dados permitidos
`{version:1, calendar:[{date,shift}], salaries:[{paymentMonth,net,currency,status}]}`.
A fonte é a lógica existente `factoryScheduleDay` / `dashboardSalaryCards`, incluindo bônus, escala, folgas e descontos. Se descontos não estiverem configurados, o líquido é nulo e deve aparecer como indisponível, não como bruto. A projeção usa o mês de pagamento e não o de trabalho. Não há saldos, nomes, e-mails, identificadores de banco, comprovantes, notas ou transações. O calendário trata dia/noite/folga/folga forçada/desconhecido; no sankoutai turno intermediário é mapeado como dia para a paleta de dois turnos da Board.

## Testes e staging
- `node integrations/casa-ai-board/projection.test.cjs`
- Aplicar `outputs/finance-pwa/supabase-casa-board-preview.sql` somente a um Supabase de staging; autenticar com duas contas de teste e dados fictícios.
- `CASA_BOARD_PREVIEW=1 npm run build` inclui a interface e o bridge. Sem essa variável, o build normal permanece inalterado.
- Testar autorização de fonte própria, rejeição de fonte de outro membro e de fonte local não reivindicada; rejeição de campos extras, token incorreto, expiração, revogação, remoção da família e exclusão da fonte. Confirmar bloqueio de acesso direto à tabela e demais RPCs por anon. Testar alterações e concorrência em dois dispositivos.
- Validar salários e dias contra as telas originais do Nekuma, inclusive holerite não configurado, mudança de mês no Japão, folga forçada e deduções da empresa.
- Próxima etapa: conectar a interface da CASA AI Board ao módulo `board-client.mjs`, com dois vínculos independentes, estados real/indisponível/desatualizado e atalho para editar folga. Fazer teste de integração completo e só depois aprovar implantação.
