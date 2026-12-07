# Ordens de Corte — Bioenergética Aroeira (V48)

Este repositório contém a versão V48 do painel de Ordens de Corte, incluindo o módulo local de Conferência de Ordens de Serviço.

## O que está incluído

- `app.py`: servidor local Flask, autenticação, consultas Oracle, exportações e APIs do painel.
- `index.html`: interface do dashboard. Mantida sem redesign.
- `check.js`: arquivo JavaScript auxiliar que acompanha a versão V48.
- `SQL_CONSULTA.sql` e `SQL_CONSULTA_OS.sql`: consultas utilizadas pelos dois módulos.
- `fazendas.json`: coordenadas e informações usadas no mapa.
- `INICIAR.bat` e `INSTALAR_DEPENDENCIAS.bat`: inicialização e instalação no Windows.
- `requirements.txt`: dependências Python.
- `.env.example`: modelo de configuração local, sem credenciais.
- `gerar_hash_senha.py`: gera o hash da senha de acesso sem gravar a senha no código.

## Importante sobre o GitHub

O GitHub guarda o código e o histórico do projeto. **Enviar estes arquivos ao GitHub não coloca o dashboard no ar.** O painel depende de um servidor Python/Flask e de uma conexão ODBC com o Oracle; o GitHub Pages não executa esse backend nem acessa o DSN `controle_agr`.

Recomendação: crie o repositório como **Privado**, pois o projeto contém nomes de usuários internos, consultas e estrutura do banco da empresa.

## Configuração para executar no Windows

1. Tenha o driver Oracle ODBC instalado e o DSN `controle_agr` configurado no Windows.
2. Copie `.env.example` para um arquivo chamado `.env` na mesma pasta do `app.py`.
3. Preencha no `.env` as variáveis `ORACLE_USER` e `ORACLE_PASSWORD`. Confira também `ORACLE_DSN` e `ORDENS_PORT`.
4. Gere o hash da senha de acesso executando `python gerar_hash_senha.py`. Cole a linha apresentada dentro do `.env` como `ORDENS_LOGIN_PASSWORD_HASH`.
5. Gere uma chave de sessão com `python -c "import secrets; print(secrets.token_hex(32))"` e cole o resultado em `ORDENS_SESSION_SECRET` no `.env`.
6. Execute `INSTALAR_DEPENDENCIAS.bat` uma vez.
7. Execute `INICIAR.bat` para abrir o painel em `http://127.0.0.1:4285/`.

O `.env` é ignorado pelo Git e não deve ser enviado ao repositório.

## Enviar para um repositório GitHub

1. Crie um repositório novo no GitHub e marque a opção **Private**.
2. Extraia o ZIP deste projeto no computador.
3. Envie o conteúdo da pasta para o repositório. Inclua os arquivos `.py`, `.html`, `.sql`, `.json`, `.bat`, `requirements.txt`, `README.md`, `.gitignore` e `.env.example`.
4. **Não envie** `.env`, `config_web.json`, `config_web_os.json`, senhas, tokens ou arquivos de configuração locais.

## Publicação web antiga

As chaves de publicação do AppDeploy foram removidas deste pacote para evitar que credenciais fossem parar no GitHub. As funções antigas de publicação por AppDeploy não ficam configuradas nesta cópia. O repositório, por si só, não reativa os links hospedados anteriormente.

Para voltar a disponibilizar o painel pela internet, será necessário configurar uma hospedagem compatível com Python/Flask e planejar como ela receberá os dados publicados. Não coloque usuário/senha Oracle ou tokens de hospedagem no código-fonte.

## Segurança

- Não coloque credenciais Oracle, chaves de sessão, hash de senha ou tokens em arquivos versionados.
- Não publique este repositório publicamente sem uma revisão de segurança e autorização da empresa.
- O login atual usa uma senha comum configurada por hash no `.env`; para uso corporativo permanente, o ideal é adotar senhas individuais por usuário.
