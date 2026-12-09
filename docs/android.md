# Robô no Android

O robô pode rodar num celular Android, em segundo plano, dentro de um app que leva também o
ZapGate. O app tem repositório próprio:
[pelada-android](https://github.com/MarcoFilho1/pelada-android). Lá está como ele funciona, as
telas e como montar e instalar.

Aqui fica o que é **do robô e do site**:

| O quê | Onde |
| --- | --- |
| Empacotar o robô num arquivo só | `scripts/compilar-robo-android.mjs` |
| Pacote de ensaio (sem WhatsApp e sem o banco de verdade) | `scripts/android/montar-pacote-ensaio.mts` |
| Pacote de verdade, a partir da configuração do Mac | `scripts/android/montar-pacote.mjs` |
| Publicar uma atualização assinada | `scripts/android/publicar-robo.mjs` |
| Receber o sinal de vida do celular | `/api/robo/sinal` no site |
| Ser avisado quando o celular some | `scripts/android/instalar-vigia.sh` (serviço) e `vigiar-sinal.mjs` |

O banco (Neon) e a IA (Anthropic) continuam na nuvem; o que vai para o celular é a conexão com o
WhatsApp e a lógica do robô.

## O robô empacotado

```sh
node scripts/compilar-robo-android.mjs      # sai dist/android/robo.mjs e versao.json
```

No celular não há `node_modules`, então as dependências vão dentro do arquivo. Ficam de fora a
Baileys (lá o robô só fala com o WhatsApp pelo ZapGate) e o PGlite (banco de ensaio, carregado
só se o pacote de ensaio trouxer). A versão vem do último commit: o número é a data do commit, e
é por ele que o app decide se uma atualização é mais nova.

No código do robô a única diferença é que o `caffeinate` (manter o Mac acordado) só é chamado no
Mac; no celular quem faz isso é o app.

## Ensaio

O pacote de ensaio usa o **motor simulado** do ZapGate (nada chega ao WhatsApp) e um **banco de
mentira** com jogadores de nomes inventados:

```sh
pnpm tsx scripts/android/montar-pacote-ensaio.mts                                   # só comandos
ANTHROPIC_API_KEY=... pnpm tsx scripts/android/montar-pacote-ensaio.mts --com-ia    # com a IA (gasta crédito)
```

Sai em `dist/android/pacote-ensaio.zip`. No app aparece a aba **Ensaio**, uma conversa de mentira
com o robô, no grupo ou no privado.

## Atualização

O app consulta um arquivo pequeno, o *manifesto*, de 6 em 6 horas e, havendo versão mais nova do
robô, baixa, confere, troca e reinicia só o robô. Se a versão nova não ficar de pé em 3 minutos,
ele volta para a anterior.

Cada versão é **assinada** aqui, com uma chave privada que nunca sai do computador. O app só tem
a chave pública. Por isso o lugar onde os arquivos ficam hospedados não precisa ser de confiança.

```sh
node scripts/android/publicar-robo.mjs chave    # uma vez: cria a chave e mostra a pública
node scripts/android/publicar-robo.mjs          # empacota, assina e gera dist/android/publicar/
```

**Onde ficam os arquivos.** O manifesto fica no próprio site (`/api/robo/atualizacao`, tabela
`robo_manifesto`, migração `0009`); os arquivos (o robô e, quando há, o APK) ficam no
armazenamento de arquivos da Vercel (Blob), cada um num endereço com um sufixo sorteado que só
aparece dentro do manifesto.

- `GET /api/robo/atualizacao`: o app pergunta se há versão nova. Pede `ROBO_ATUALIZACAO_CHAVE`,
  que vai no pacote do aparelho (`atualizacao_token`) e só lê.
- `PUT /api/robo/atualizacao`: publica um manifesto. Pede `ROBO_PUBLICAR_CHAVE`, que fica só com
  quem publica.

São duas chaves de propósito. E nenhuma delas basta para mandar código ao robô: isso exige a
chave de assinatura, que o site nunca vê.

```sh
node scripts/android/publicar-robo.mjs --subir   # empacota, assina, manda os arquivos e publica
```

`--subir` lê `ROBO_ATUALIZACAO_URL`, `ROBO_PUBLICAR_CHAVE` e `BLOB_READ_WRITE_TOKEN` (o token do
Blob store do projeto na Vercel) do ambiente ou de
`~/Library/Application Support/PeladaRobo/android-publicar.env`.

O manifesto leva também as **novidades**: a primeira seção do `NOVIDADES.md` (raiz do repositório),
escrita para o dono, sem termo técnico. O app guarda cada atualização com essas linhas e mostra em
Ajustes › Última atualização. Mudou algo que o dono percebe? Acrescente a linha no `NOVIDADES.md`
no mesmo PR.

Depois de publicar, o `--subir` apaga do armazenamento o que o manifesto novo não usa mais. Ficam
a versão no ar e a anterior (a reserva, para voltar atrás), do app e do robô. Cada app ocupa uns
70 MB e o plano grátis da Vercel dá 1 GB: sem essa limpeza o espaço enche em poucos dias. A regra
está em `scripts/android/guardar-duas.mjs`.

**Publicar sozinho a cada merge na `main`.** Um serviço do Mac confere a `main` de 5 em 5
minutos; quando ela muda e a mudança mexe no robô (código, dependências ou empacotamento), ele
empacota, assina e publica, e mostra uma notificação. A chave de assinatura continua só no Mac;
por isso só publica com o Mac ligado.

```sh
git clone <repositório> ~/pelada-publicar && cd ~/pelada-publicar
scripts/android/instalar-publicador.sh          # instala; `tirar` desinstala
tail ~/Library/Logs/PeladaRobo/publicar.log
```

A cópia tem de ficar fora da Mesa e de Documentos (o macOS não deixa serviços lerem essas pastas).

Para incluir uma versão nova do próprio app:
`publicar-robo.mjs --subir --app=caminho.apk --app-versao=0.2.0 --app-numero=2`. O app baixa o
APK sozinho e mostra o botão de instalar; o Android sempre pede a confirmação de quem está com o
aparelho (instalar em silêncio não é permitido a apps comuns).

## Sinal de vida

De 10 em 10 minutos, com o robô ligado, o app conta ao site como está: estado da conta do
WhatsApp, se o robô está rodando, quedas, versões, bateria e as últimas linhas que o próprio app
escreveu (ligou, caiu, atualizou). **Nunca** vai conversa, nome nem número de ninguém.

Cada sinal e cada pergunta ligam uma função paga na Vercel. Em dez/2026, o sinal de minuto em
minuto, o vigia de 2 em 2 minutos e a busca dos times de 20 em 20 segundos (nos dias sem pelada)
estouraram o plano grátis. Antes de encurtar um desses intervalos, faça a conta.

**No site** (`/api/robo/sinal`, tabela `robo_sinais`, migração `0008`):

- `POST`: o app manda o sinal.
- `GET`: responde `200` se está tudo certo e `503` com a frase do problema quando o celular sumiu
  (sem sinal há mais de 25 minutos), o WhatsApp desconectou ou o robô parou.
- As duas pedem a chave `ROBO_SINAL_CHAVE` (24+ caracteres) em `Authorization: Bearer`. Sem essa
  variável no site, a rota recusa todo mundo.

**Para ser avisado**, um serviço do Mac vigia o sinal de vida o tempo todo:

```sh
cd ~/pelada-publicar && scripts/android/instalar-vigia.sh          # instala (tirar: ... instalar-vigia.sh tirar)
tail ~/Library/Logs/PeladaRobo/vigia.log                           # o que ele viu
```

Ele lê `ROBO_SINAL_URL` e `ROBO_SINAL_CHAVE` de
`~/Library/Application Support/PeladaRobo/android-publicar.env`, pergunta de 10 em 10 minutos e
mostra uma notificação do macOS quando aparece um problema e quando volta ao normal (sem repetir
o mesmo aviso a cada volta). Para olhar na hora, sem serviço:

```sh
ROBO_SINAL_URL=… ROBO_SINAL_CHAVE=… node scripts/android/vigiar-sinal.mjs --uma-vez
```

**Aviso também no celular (opcional).** Com `ROBO_ALERTA_URL=<endereço>` no mesmo arquivo, o vigia
manda o mesmo texto por POST para lá, no formato do [ntfy](https://ntfy.sh) (um tópico de nome
difícil de adivinhar, assinado no app do ntfy no celular). Vai só a frase do problema, nunca
conversa, nome nem número.

Limites: o vigia só avisa com o Mac ligado e acordado. E um celular que vai para um lugar sem
internet aparece como "sumiu" até voltar: nesse caso o aviso é esperado.

Por que o aviso não chega pelo WhatsApp do robô: o número do robô está no celular que sumiu.

**Para pôr no ar:** rodar a migração `0008` no banco, criar `ROBO_SINAL_CHAVE` na Vercel e
publicar o site.

## Aviso de bateria baixa

Se o aparelho desligar, o robô para. Por isso o robô avisa no privado quando a bateria desce, uma
vez em cada degrau: **20%, 15%, 10%, 5%, 3%, 2% e 1%**. No carregador ele não avisa, e a conta zera.

- **Quem recebe:** o dono (1º de `ROBO_ADMINS`) e os números de `ROBO_BATERIA_AVISAR` (separados
  por vírgula) no `.env` do robô, para quem anda com o aparelho. Esses números precisam estar em
  `allow_initiate` nas regras do ZapGate.
- **De onde vem o nível:** o app escreve de minuto em minuto o arquivo de `ROBO_BATERIA`
  (`{"nivel":17,"carregando":false,"quando":<ms>}`). Leitura com mais de 5 minutos não vale.
- **De noite:** entre 23:00 e 08:00 o robô não começa conversa. O aviso sai às 08:00, com o nível da hora.
- **Depois de reiniciar** (atualização, por exemplo) o robô esquece o degrau e pode repetir um aviso.

## Mudar o robô do Mac para o celular

O pacote de verdade é montado a partir do que o robô usa hoje no Mac:

```sh
node scripts/android/montar-pacote.mjs --com-sessao \
  --sinal-url=https://<site>/api/robo/sinal --sinal-chave=<a chave> --aparelho="celular do Fulano" \
  --atualizacao-url=https://…/manifesto.json --atualizacao-chave=<a pública>
```

Ele copia as regras do ZapGate e a configuração do robô como estão (conta, limites, grupos,
organizadores, Pix, horários) e muda só o necessário: caminhos, e as chaves entre o robô e o
ZapGate, que são criadas novas para o celular. As opções de sinal e de atualização são opcionais.

**Com `--com-sessao`** a sessão do WhatsApp vai junto: para o WhatsApp continua sendo o mesmo
aparelho conectado, então não precisa parear de novo. **Sem** ela, o celular pareia pelo código
de 8 letras na tela Conectar.

A ordem, no dia:

1. No Mac, desligar o robô e o ZapGate, e não ligar mais nessa conta:
   `launchctl bootout gui/$(id -u)/com.pelada.robo` e `launchctl bootout gui/$(id -u)/zapgate`.
2. Montar o pacote (comando acima) e mandar o `dist/android/pacote.zip` direto para o aparelho.
3. No app: **Importar pacote**, permitir bateria e notificação, **Ligar**.
4. Conferir no Início que aparece "WhatsApp conectado" e, no Mac, `vigiar-sinal.mjs --uma-vez`.
5. Apagar o pacote do computador e do aparelho (ele leva a chave do banco e a da IA).

Nunca os dois ligados na mesma conta: foi o que derrubou a sessão em 10/11.

**Para voltar ao Mac:** desligar o robô no app e **parear de novo no Mac** (`zapgate pair pelada`).
Se a sessão foi para o celular, a cópia que ficou no Mac está desatualizada (as chaves da conversa
avançam a cada mensagem) e não deve ser religada.

## A auto-revisão com o robô no celular

A revisão das 23h (`claude -p`) continua no Mac, mas o robô está longe. A ponte entre os dois é o
banco, que os dois já alcançam. Liga-se criando o arquivo vazio
`~/Library/Application Support/PeladaRobo/robo-no-celular` no Mac; no celular o robô já usa o
banco sozinho (em qualquer sistema que não seja o macOS).

| Passo | Como acontece |
| --- | --- |
| **Guardar o que o robô viveu** | o robô grava cada conversa e cada linha do registro dele na tabela `robo_diario` (7 dias, como o diário em arquivo) |
| **Revisar** | antes de chamar o Claude Code, o `rodar.sh` traz do banco as conversas e o registro do dia para os arquivos de sempre (`scripts/revisao/ponte.mjs baixar`). O Claude Code continua sem acesso ao banco |
| **Avisar o dono** | o resultado vira o recado `resultado` na tabela `robo_recados`; o robô lê na volta de cada minuto e manda no privado |
| **"Pode mergear"** | o robô deixa o recado `pedido`; o serviço do Mac que confere a `main` de 5 em 5 minutos vê o pedido, roda os testes, junta o PR e deixa o recado `merge`, que o robô lê e avisa |
| **A correção chegar** | o merge muda a `main`, o mesmo serviço publica, e o celular troca o robô na busca seguinte |

Os recados têm os mesmos nomes dos arquivos da pasta de troca que o robô usa quando roda no
próprio Mac. O Mac precisa estar ligado às 23h e para juntar, como já era.

As conversas do grupo (nomes e mensagens) passam a ficar 7 dias no banco, e não só no disco do Mac.

## O que não vai para o celular

- **A auto-revisão (`claude -p`)** continua no Mac, falando com o robô pelo banco (acima).
- **As mensagens que saíram pelo ZapGate** (a tabela `activity` do `gate.db`) ficam no celular: a
  revisão trabalha só com as conversas e o registro do robô.

## Anotar pelo app, sem internet

O celular do robô pode ficar sem internet no campo. O app anota as partidas guardando tudo no
aparelho e manda ao site quando a rede volta. A rota é `/api/robo/anotacao`, com a chave do
aparelho (`ROBO_SINAL_CHAVE`, a mesma do sinal de vida):

- `GET ?data=AAAA-MM-DD`: os times do sorteio, os jogadores ativos (para completar e para goleiro)
  e as partidas já encerradas. O app guarda isso quando tem rede.
- `POST`: as partidas anotadas, cada uma inteira (times, quem completa, goleiros, horários, pausa,
  moeda do empate e os lances na ordem). Cada partida leva uma identificação criada no app
  (`origem`, coluna nova em `partidas`, migração `0011`): mandar a mesma duas vezes não grava duas.
  A resposta diz, por partida, `gravada`, `repetida`, `corrigida` ou `recusada` com o motivo; uma
  recusada não impede as outras.
- **Corrigir no app** uma partida que já foi enviada: o app manda a mesma `origem` com
  `substituir: true`. O site troca os lances gravados pelos que vieram e refaz o resultado (o
  elenco da partida não muda). Um lance posto na correção vem com `tempoMs: null`, como no
  Corrigir do site.
- O `GET` também diz `cancelada`, para o app avisar antes de alguém anotar numa pelada cancelada.

**O resumo do fim da pelada e o lembrete do Pix** passam a lidar com a falta de rede:

| Situação | O que o robô faz |
| --- | --- |
| Tem rede no campo (alguém roteou) | o de sempre: resumo entre 22:35 e 22:40, lembrete do Pix logo depois |
| A rede volta antes das 23:30 | espera o app mandar as partidas ao banco e então manda o resumo e o lembrete |
| A rede volta depois das 23:30 | manda os dois na manhã seguinte, entre 8h e meio-dia, como "ontem" |

O robô sabe que o app ainda tem partida para mandar por um arquivo: o app cria o arquivo de
`ROBO_ANOTACAO_PENDENTE` enquanto há partida aberta ou partida que não chegou ao banco, e apaga
quando termina. Um robô recém-instalado não manda o resumo de uma noite anterior à instalação.

