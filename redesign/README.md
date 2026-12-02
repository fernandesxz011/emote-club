# Prévia do novo visual em React

Exploração por emoção, busca, detalhes e cópia do ID usando o `seed.json` e os PNGs originais de `assets/`. A versão principal do catálogo continua na raiz do repositório.

Requer Node.js 24 (a mesma versão usada na validação automática). A partir da raiz:

```sh
npm --prefix redesign ci
npm run build:redesign
npm --prefix redesign run preview
```

Abra `http://127.0.0.1:4173/`. O build funciona em Windows, macOS e Linux, sem Python ou Pillow. Também pode ser executado de outra pasta com `node /caminho/do/projeto/redesign/build.mjs`.

O resultado fica em `redesign/dist/`: `index.html`, JavaScript, CSS e imagens. Sirva ou copie a pasta completa; as imagens são carregadas separadamente e usam lazy loading nos cards.

Os salvos desta prévia ficam apenas neste navegador, separados da coleção da conta. Login e inclusão de emotes continuam no catálogo principal; os links do cabeçalho levam até ele. Esta prévia não acessa a API e não sincroniza contas ou contribuições.

O build gera os dados em memória e não publica credenciais, metadados Git ou código do servidor. A prévia tem `noindex` enquanto o visual está em avaliação. Os comandos de publicação existentes continuam gerando a interface principal.
