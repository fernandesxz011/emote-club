# Emote Club

Catálogo compartilhado de emotes Roblox, com coleção pessoal e cadastro de novos itens.

A interface de produção usa a apresentação por emoções com a lógica de contas, sessões e colaboração da aplicação principal. A prévia React continua disponível em `redesign/` como referência visual independente.

## Analisador de roteiros

Em **Emotes para o seu roteiro**, envie o roteiro do **Google Docs (.docx)** ou uma **planilha (.xlsx)**. PDFs não são aceitos. O limite por arquivo é 50 MB. Em tabelas, o leitor separa a **quarta coluna, D (descrição do take)**, da **terceira coluna, C (falas em português)**. Somente a emoção facial indicada na D determina os emotes. A coluna C aparece em **Ver texto da cena**, como contexto, e não influencia a escolha.

O Word preserva a estrutura da tabela, sem depender de bordas desenhadas. Cabeçalhos de arco podem aparecer em parágrafos ou linhas mescladas. Documentos Word sem tabela também são aceitos: organize o roteiro em parágrafos com cabeçalhos como `ARCO 3` e linhas como `ROSTO FELIZ`. Nesse formato, cada linha `ROSTO ...` inicia uma cena; não há coluna C para mostrar como contexto. Arquivos antigos `.doc` precisam ser salvos como `.docx` no Word ou Google Docs.

Cada linha `ROSTO ...` da coluna D inicia uma cena. O filtro mantém a expressão facial e descarta ações e objetos que apareçam no restante do take, inclusive na mesma linha. Nomes e IDs de emotes nas instruções também não substituem esse filtro. Para uma emoção reconhecida, são sugeridos cinco emotes relacionados disponíveis no catálogo, sem repetir itens. Expressões desconhecidas recebem uma indicação clara, sem sugestões aleatórias.

No Word, tabelas com mesclagens que impeçam identificar C e D também recebem uma mensagem clara. As falas de C são associadas à célula correspondente da D, inclusive quando há mais de uma cena nessa célula.

A interface mostra inicialmente 25 cenas; use **Mostrar mais cenas** para continuar. Os limites são 1000 cenas e 200 mil caracteres por coluna. A leitura e as recomendações acontecem no próprio navegador, sem envio do roteiro à API ou armazenamento pelo Emote Club.

Para Google Docs, use **Arquivo → Fazer download → Microsoft Word (.docx)**. Para Google Planilhas, escolha **Microsoft Excel (.xlsx)**. O arquivo é descompactado e lido localmente, com validação de integridade, tamanho e XML. Confira os movimentos na página oficial do Roblox antes da gravação.

Clique na imagem ou no nome de uma sugestão para copiar seu ID. O botão ao lado abre a página oficial do emote no Roblox.

Depois da análise, use **Filtrar por arco** para mostrar apenas as cenas e sugestões de um arco, como **Arco 3**. Os cabeçalhos `ARCO 1`, `ARCO 2` etc. identificam o início de cada trecho, inclusive quando a tabela continua nas páginas seguintes. A seleção informa a quantidade de cenas do arco e mantém a paginação em grupos de 25. **Todos os arcos** restaura o roteiro completo; cenas sem associação segura ficam em **Sem arco identificado**. Sem marcadores, todas as cenas continuam disponíveis. A identificação do arco organiza os resultados e não altera a escolha da emoção na coluna D.

Para ver só algumas linhas do roteiro carregado, use **Escolher linhas específicas**: marque as linhas na lista ou digite números e intervalos, como `12, 15, 20-30`. Em planilhas, valem os números das linhas; em `.docx`, a ordem das cenas. A lista acompanha o arco escolhido, e trocar de arco limpa a seleção.

A categoria **Malvado** reúne 25 emotes de vilão de [`malvados.json`](malvados.json) e é usada nos rostos maliciosos. O Worker (`npm run build`) inclui a coleção e aceita a categoria. Enquanto essa versão não for implantada na API, o site mostra os emotes a partir do arquivo local e eles não podem ser salvos na conta nem enviados pela equipe.

## Pessoas e coleções

A aba **Pessoas** permite buscar contas, abrir perfis e consultar as abas **Enviados** e **Salvos**. Essa área exige login e fica disponível para todos os usuários cadastrados. As coleções salvas são visíveis aos demais membros conectados; salvar ou remover um emote continua alterando somente a coleção da própria conta.

Novos envios são vinculados ao identificador permanente da conta. Mudar o nome exibido não altera a autoria. Os envios anteriores à migração de autoria permanecem no catálogo compartilhado, mas não são atribuídos a um perfil por coincidência de nomes.

A API oferece `/api/people` para busca paginada e `/api/people/:username` para consultar um perfil. Ela retorna somente informações públicas entre membros e emotes do catálogo. Senhas, sessões e identificadores internos não fazem parte dessas respostas.

## Desenvolvimento e validação

Use Node.js 24. A aplicação principal não tem dependências para instalar. Execute a validação:

```sh
npm test
npm run build
npm run build:pages
```

A pasta [`redesign/`](redesign/README.md) contém a prévia em React do novo visual, com instruções para instalar, gerar e executar localmente. Os salvos da prévia são locais ao navegador; os recursos de conta e colaboração continuam na aplicação principal. O workflow `ci.yml` valida os testes e os três builds em pushes para `main` e pull requests.

## GitHub Pages

O GitHub Pages hospeda a interface e o acervo inicial. Login, sessões, emotes adicionados e coleções pessoais usam a API hospedada separadamente; esses dados não entram no pacote público.

1. Em **Settings → Pages → Build and deployment → Source**, selecione **Deploy from a branch**.
2. Em **Branch**, selecione **gh-pages**, pasta **/ (root)**, e clique **Save**. Essa branch já contém o site estático completo.
3. O site será publicado em `https://fernandesxz011.github.io/emote-club/`.
4. A API padrão é `https://emote-club-studio.fernandesxz011.chatgpt.site`. O cadastro usa usuário e senha do Emote Club; marcar **Lembrar neste computador** mantém a sessão por até 30 dias, sem guardar a senha. Sem marcar, a sessão dura no máximo 12 horas e fica na aba atual.

A branch `main` contém o código-fonte. A branch `gh-pages` contém somente os arquivos públicos gerados. O workflow `.github/workflows/pages.yml` fica disponível para execução manual caso o repositório seja configurado futuramente para publicação via GitHub Actions; ele não concorre automaticamente com a publicação pela branch.

Para gerar o pacote localmente:

```sh
npm run build:pages
node --test tests/pages.mjs
```

O resultado fica em `pages/`, com `config.js` gerado apenas com a URL pública da API. O build copia uma lista limitada de arquivos estáticos e imagens/fontes. Código do servidor, `.openai`, migrações e arquivos de ambiente não são publicados.

Os caminhos estáticos são relativos para funcionar tanto no domínio principal quanto em uma URL de projeto como `https://usuario.github.io/emote-club/`. Sem a API disponível, o acervo inicial continua consultável; funções de conta e colaboração precisam da conexão.

Para atualizar a produção, valide as alterações na `main` e publique primeiro o Worker com as migrações pendentes, incluindo `0003_emote_authorship.sql`. A área Pessoas depende dessa versão da API. Depois gere `pages/` com `npm run build:pages` e publique somente seu conteúdo na branch `gh-pages`. Aguarde o workflow **pages build and deployment** terminar com sucesso e confira a URL pública. A migração adiciona a autoria dos novos envios sem substituir contas ou coleções existentes.
