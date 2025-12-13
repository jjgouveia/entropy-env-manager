# Change Log

All notable changes to the "entropy-env-manager" extension will be documented in this file.

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

## [Unreleased]

### Added

- Internacionalização do manifesto e dos textos em runtime (suporte a en e pt-BR)
- Arquivos `package.nls.json` (default), `package.nls.pt-br.json` e `package.nls.en.json`
- Arquivos `l10n/bundle.l10n.json` (default), `l10n/bundle.l10n.pt-br.json` e `l10n/bundle.l10n.en.json`

### Changed

- Inglês (en) passou a ser o idioma padrão; PT-BR continua disponível via locale `pt-br`

## [0.0.1] - 2025-12-13

### Added

- Estrutura inicial da extensão com view dedicada na Activity Bar ("Ambientes")
- TreeView de ambientes Python com seções: "Ambiente ativo" e "Outros ambientes"
- Descoberta automática de ambientes virtuais via busca por `pyvenv.cfg` (suporte a multi-root)
- Criação de ambientes virtuais via `python -m venv` com sugestão de caminho padrão na raiz do projeto
- Ativação de ambiente atualizando `python.defaultInterpreterPath` no escopo do workspace folder
- Comando para desativar o ambiente (removendo o interpretador configurado)
- Botão para abrir terminal já configurado com o ambiente ativo
- Seção "Dependências" por ambiente (lista via `pip list`)
- Geração de `requirements.txt` por ambiente (via `pip freeze`)
- Seção "Detalhes" por ambiente (mesmo inativo): versão do Python, executável, prefixos, versão do pip, implementação e plataforma

### Changed

- Ícones dos comandos no topo da view (refresh, desativar, abrir terminal) para reduzir ruído visual

### Fixed

- Ajustes de tipagem e cache para suportar carregamento de detalhes por ambiente