# Rota3D

Transforma um arquivo GPX de corrida em uma placa/troféu 3D imprimível: relevo real do terreno, ruas do OpenStreetMap, trajeto em alto-relevo e faixa com título, nome, data e estatísticas.

## Rodar

```
node server.js
```

Abra http://localhost:3200 (ou http://localhost:3200/?exemplo=1 para carregar a rota de exemplo). Não há dependências para instalar. A porta padrão é 3200 para não brigar com o core do FlowGB (3000).

- Painel (pedidos em Kanban, agenda, clientes, preço e WhatsApp): http://localhost:3200/admin (senha em `ADMIN_PASSWORD`)
- Arquivos de impressão na tela principal (3MF/STL), só para você: `?arquivos=1`

Configuração: copie `.env.example` para `.env`. Sem nada configurado tudo funciona em modo de teste (pagamento simulado, pedidos em `data/orders.json`, WhatsApp só no terminal).

## Como funciona

- Tudo é gerado no navegador (`public/app.js`, Three.js via CDN).
- Relevo: tiles Terrarium (AWS Terrain Tiles), decodificados em grade de 0,8 mm.
- Ruas: Overpass API (OpenStreetMap), com servidor espelho se o principal falhar. Em áreas maiores que 12 km só entram as vias principais.
- Formatos: básico, lateral, retrato, redondo e hexágono. Teste rápido: `?exemplo=1&formato=redondo&montado=0`.
- Toda a geometria da placa usa polígonos convexos no plano XZ (recorte Sutherland-Hodgman). O terreno é recortado pelo contorno da peça e as paredes usam os mesmos pontos de cruzamento da malha, para a peça sair fechada.
- Montagem por encaixe (3 peças):
  - **Placa**: moldura com dois rebaixos (mapa e informações) separados por uma nervura.
  - **Mapa**: terreno + ruas + trajeto (cada um com sua cor), encaixa no rebaixo maior.
  - **Texto**: plaquinha + letras, encaixa no rebaixo menor.
  - A folga do encaixe é ajustável em "Encaixe das peças".
- Ruas e água passam por `/api/overpass` no `server.js`, com cache em `data/cache/overpass` e espelhos alternativos, porque o Overpass público fica sem capacidade com frequência. O modelo aparece antes, com relevo e trajeto, e é refeito quando ruas e água chegam.
- Cores no Bambu Studio/Orca: o 3MF leva só `Metadata/model_settings.config` (filamento por parte); cada cor diferente vira um filamento, na ordem da legenda do site. O Bambu só lê esse arquivo quando o modelo se identifica como `BambuStudio` no metadado `Application`. Não enviamos `project_settings.config`: um arquivo parcial fazia o Bambu criar perfis quebrados (parede externa 0, impressora sem seleção). Por isso ele mostra o aviso "versão antiga, carregando apenas geometria", que é inofensivo.
- A moldura é gerada como um único sólido fechado (sem faces sobrepostas). Peças coladas umas nas outras faziam o fatiador "consertar" a malha e preencher os rebaixos.
- No modo separado, as peças são organizadas em fileiras dentro de uma mesa de 256 × 256 mm.
- Estilos de mapa: relevo + ruas, só relevo, só ruas (plano) ou só trajeto. O GPX só tem o trajeto; ruas e relevo vêm do OpenStreetMap e do AWS Terrain.
- Exportação: 3MF com cores por peça (montado, ou as 3 peças lado a lado já apoiadas na mesa) e STL (único ou zip com um arquivo por parte). Coordenadas com Z para cima, em mm.

## Venda e produção

1. O cliente monta a placa e vê o preço. A conta é a mesma da planilha: `((g × 0,17 + h × 0,11 × kWh) × (1 + perda)) ÷ (1 − margem)`, com horas = gramas ÷ 14,2.
2. Em **Comprar** ele escolhe na agenda o dia de início. O prazo é `arredondar_para_cima(horas ÷ 6) + 1` dias (12 h = 3 dias). Cada pedido ocupa uma vaga em todos os dias do prazo, e a capacidade (1 ou 2 pedidos ao mesmo tempo) fica no painel.
3. Ele informa nome, WhatsApp e observação e vai para a InfinitePay (Pix ou cartão). A data fica reservada por 60 min enquanto não paga.
4. Quando o pagamento é confirmado (webhook, ou a página do pedido conferindo na volta), ele recebe no WhatsApp a confirmação com o link do comprovante. O pedido entra em "Na fila".
5. No painel, arrastar o pedido no Kanban envia a mensagem da etapa (Em produção, Pronto, Entregue, Cancelado). Os textos ficam em "Preço e prazos". Quando o pedido vai para Pronto ou Entregue, os dias que sobraram voltam para a agenda.

O servidor recalcula o preço pelo volume das STL enviadas, sem confiar no valor do navegador. Os arquivos de cada pedido (STL por peça, 3MF e prévia) ficam em `data/orders/<id>/`.

### Integração com o core do FlowGB

Não precisa mudar nada no FlowGB, só usar a Core API que já existe:

- **Pedidos**: tabela dinâmica "Encomendas Rota3D" no workspace do Rota3D, criada sozinha na primeira vez. Ela aparece também no painel do FlowGB (tabelas e gráficos). A coluna `dados` guarda o pedido completo e não deve ser editada à mão; a coluna `etapa` pode.
- **WhatsApp**: `POST /messaging/messages`, pelo número conectado no workspace. Conecte por QR em `/admin` → WhatsApp. Use um número por QR: num número oficial, texto livre só chega a quem escreveu nas últimas 24h.
- **InfinitePay**: o Rota3D cria o link e confere o pagamento direto na InfinitePay, como o core faz. Só precisa da InfiniteTag.

Passos:

1. No `.env`: `CORE_URL` (endereço do core) e `CORE_API_MASTER_KEY`.
2. `node scripts/criar-negocio-core.js seu-email@exemplo.com` cria o negócio "Rota3D" no core e mostra o `CORE_WORKSPACE_ID`.
3. Coloque o `CORE_WORKSPACE_ID` no `.env` e reinicie. Em `/admin` → WhatsApp, conecte o número.
4. `INFINITEPAY_HANDLE` = sua InfiniteTag. Em produção, `PUBLIC_URL` com https (sem isso a InfinitePay não chama o webhook; a página do pedido confere quando o cliente volta).

Em produção os arquivos dos pedidos ficam no disco do servidor (`data/`): use um volume persistente.
