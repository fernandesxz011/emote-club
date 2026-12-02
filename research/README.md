# Conferência do acervo — ampliação de 02/12/2026

O catálogo selecionado contém 325 IDs distintos, com 25 por categoria. Os 195 IDs da versão anterior foram preservados. A ampliação adiciona 130 entradas, dez por categoria, sem repetir nenhum dos 205 IDs públicos consultados, incluindo os envios da comunidade. A data de entrada não é a data de lançamento no Roblox.

## Critérios aplicados

- ID, nome e criador obtidos no catálogo oficial; tipo `EmoteAnimation` (61).
- Preço listado, sem indicação de moderação, restrição ou Off Sale nas respostas consultadas. `isPurchasable` só é registrado quando a API o fornece expressamente. Preço listado e compra confirmada são evidências distintas.
- Miniatura oficial com estado `Completed`; todos os 325 PNGs locais têm 420×420 pixels, CRC válido e dados íntegros. As prévias da ampliação foram revisadas visualmente.
- ID do emote e payload consultados na API pública Asset Delivery. Quando acessíveis, o arquivo do emote foi lido, sua referência `AnimationId` extraída e o arquivo de animação tipo24 consultado e baixado.
- 47 itens passaram pela conferência pública completa dos arquivos. Os outros 278 exigem autenticação do Roblox para acessar o arquivo. Uma resposta 401 não prova que o emote esteja quebrado. O tipo zero devolvido pelo Asset Delivery para arquivos protegidos não substitui o tipo 61 confirmado no catálogo.
- Nenhum item foi executado dentro de uma experiência durante esta conferência. Todos mantêm `testedInGame:false`.

As categorias e descrições de uso são curadoria editorial. Elas não são uma classificação oficial do Roblox, nem uma medição de intensidade emocional.

## Referências de Zoomy e Silver

Foram vistos trechos de quatro vídeos nos players oficiais, dois de cada canal. A identidade dos canais foi conferida no [site da Prota Games](https://www.protagames.com/channels/). Não foi feita uma revisão integral dos canais nem há evidência suficiente para atribuir os novos IDs aos criadores.

`catalog-expansion-2026-12-02.json` registra os vídeos, os trechos observados e os 130 IDs selecionados. Risada, apreensão e gestos próximos ao rosto orientam a curadoria. As categorias sem evidência visual direta nesses trechos usam os nomes, descrições e prévias oficiais dos emotes, sem atribuir gestos não observados aos vídeos.

## Evidência e reprodução

`catalog-audit.json` contém as observações por ID, fontes estáveis, datas, respostas de status, tamanhos e hashes dos arquivos públicos. Não contém tokens de autenticação nem URLs CDN assinadas.

Para repetir somente a conferência pública dos arquivos:

```sh
python scripts/audit-public-emotes.py seed.json --output catalog-delivery-audit.json --workers 2
```

O script respeita `Retry-After`, mantém cache por ID e não simula uma execução no Roblox. Use `--refresh` para renovar resultados existentes.

## Fontes oficiais

- Catálogo: `https://catalog.roblox.com/v1/catalog/items/ID/details?itemType=Asset`, o endpoint batch `POST /v1/catalog/items/details` na conferência anterior e `GET /v2/search/items/details?assetTypeIds=61` na ampliação. As evidências por entrada registram o método realmente usado; a resposta de busca fornece ID, nome, criador, tipo, preço e restrições.
- Miniaturas: `https://thumbnails.roblox.com/v1/assets`.
- Asset Delivery: `https://assetdelivery.roblox.com/v2/assetId/ID` e `https://assetdelivery.roblox.com/v1/asset/?id=ID`.
- [Emotes na experiência](https://create.roblox.com/docs/characters/emotes).
- [Especificações de emotes](https://create.roblox.com/docs/avatar/emotes/specifications).
