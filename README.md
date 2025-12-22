# Entropy Env Manager

Gerencie ambientes virtuais Python (venv) direto do VS Code: descubra, ative/desative, abra terminais e exporte dependências sem sair do editor.

## Principais recursos
- Descoberta automática de ambientes virtuais (`pyvenv.cfg`) na workspace, com separação entre ativo e demais.
- Ativação/desativação do intérprete por workspace folder (usa `python.defaultInterpreterPath`).
- Terminal já configurado com `VIRTUAL_ENV` e `PATH` do ambiente ativo.
- Exportação de `requirements.txt` usando `pip freeze`.
- Criação de novos ambientes com `python -m venv`.
- Seção opcional de dependências (`pip list`) por ambiente.

## Como usar (MVP)
1. Abra a workspace/projeto Python no VS Code.
2. Na Activity Bar, abra a view **Entropy** (ícone da extensão).
3. A extensão busca `pyvenv.cfg` ignorando diretórios padrão e globs adicionais configurados.
4. Na lista:
   - **Ambiente ativo**: aparece expandido; use o menu de contexto para abrir terminal ou exportar `requirements.txt`.
   - **Outros ambientes**: selecione um e use “Ativar ambiente”.
5. Para criar um ambiente: botão “Criar ambiente virtual” no topo da view.

## Configurações
- `entropyEnvManager.additionalExcludeGlobs`: lista de globs extras a ignorar na busca (ex.: `**/legacy/**`).  
- `entropyEnvManager.showDependenciesSection`: exibe ou oculta a seção de dependências (pip list) em cada ambiente.

## Requisitos
- VS Code + extensão Python instalada.
- Python acessível no PATH ou configurado em `python.defaultInterpreterPath`.

## Dicas
- Se um ambiente não aparecer, verifique se o diretório está dentro da workspace e se contém `pyvenv.cfg`.
- Ajuste os globs de exclusão para ignorar pastas pesadas ou irrelevantes.

