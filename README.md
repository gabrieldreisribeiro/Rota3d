# Rota3D

Transforma um arquivo GPX de corrida em uma placa/troféu 3D imprimível: relevo real do terreno, ruas do OpenStreetMap, trajeto em alto-relevo e faixa com título, nome, data e estatísticas.

## Rodar

```
node server.js
```

Abra http://localhost:3000 (ou http://localhost:3000/?exemplo=1 para carregar a rota de exemplo). Não há dependências para instalar.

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

## Próximas etapas

`server.js` já tem a base de pedidos, agenda por capacidade diária e Mercado Pago (`/api/orders`, `/api/slots`, webhook), ainda não ligada à interface.
