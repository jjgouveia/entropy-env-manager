// The module 'vscode' contains the VS Code extensibility API
// Import the module and reference it with the alias vscode in your code below
import * as vscode from 'vscode';
import * as path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

type Environment = {
	name: string;
	rootUri: vscode.Uri;
	pythonPath: string;
	workspaceFolderName?: string;
};

type EnvironmentWithStatus = Environment & {
	isActive: boolean;
};

type PackageInfo = {
	name: string;
	version: string;
	latest?: string;
};

type EnvironmentDetailItem = {
	key: string;
	value: string;
};

type TreeNode =
	| { kind: 'info'; label: string }
	| { kind: 'sectionActive' }
	| { kind: 'sectionOther' }
	| { kind: 'env'; environment: EnvironmentWithStatus }
	| { kind: 'details'; environment: EnvironmentWithStatus }
	| { kind: 'detail'; environment: EnvironmentWithStatus; item: EnvironmentDetailItem }
	| { kind: 'deps'; environment: EnvironmentWithStatus }
	| { kind: 'pkg'; environment: EnvironmentWithStatus; pkg: PackageInfo };

class EnvironmentTreeItem extends vscode.TreeItem {
	readonly node: TreeNode;

	constructor(node: TreeNode) {
		const label = EnvironmentTreeItem.getLabel(node);
		const collapsibleState = EnvironmentTreeItem.getCollapsibleState(node);

		super(label, collapsibleState);
		this.node = node;

		if (node.kind === 'sectionActive') {
			this.contextValue = 'sectionActive';
			this.iconPath = undefined;
			// this.iconPath = new vscode.ThemeIcon('check');
		} else if (node.kind === 'sectionOther') {
			this.contextValue = 'sectionOther';
			this.iconPath = new vscode.ThemeIcon('folder');
		} else if (node.kind === 'env') {
			this.contextValue = node.environment.isActive ? 'environmentActive' : 'environment';
			this.description = node.environment.pythonPath;
			this.iconPath = new vscode.ThemeIcon('python');
			this.tooltip = node.environment.pythonPath;
		} else if (node.kind === 'details') {
			this.contextValue = 'details';
			this.iconPath = new vscode.ThemeIcon('info');
		} else if (node.kind === 'deps') {
			this.contextValue = 'dependencies';
			this.iconPath = new vscode.ThemeIcon('package');
		} else if (node.kind === 'detail') {
			this.contextValue = 'detail';
			this.description = node.item.value;
			this.tooltip = `${node.item.key}: ${node.item.value}`;
			this.iconPath = new vscode.ThemeIcon('symbol-field');
		} else if (node.kind === 'pkg') {
			this.contextValue = 'package';
			this.iconPath = new vscode.ThemeIcon('symbol-module');
		} else {
			this.contextValue = 'info';
			this.iconPath = new vscode.ThemeIcon('info');
		}

		if (node.kind === 'pkg' && node.pkg.latest) {
			this.description = vscode.l10n.t('Mais recente: {0}', node.pkg.latest);
			this.tooltip = `${node.pkg.name} ${node.pkg.version} → ${node.pkg.latest}`;
		}
	}

	private static getLabel(node: TreeNode): string {
		switch (node.kind) {
			case 'info':
				return node.label;
			case 'sectionActive':
				return vscode.l10n.t('Ambiente ativo');
			case 'sectionOther':
				return vscode.l10n.t('Outros ambientes');
			case 'env':
				return node.environment.workspaceFolderName
					? `${node.environment.workspaceFolderName}: ${node.environment.name}`
					: node.environment.name;
			case 'details':
				return vscode.l10n.t('Detalhes');
			case 'detail':
				return node.item.key;
			case 'deps':
				return vscode.l10n.t('Dependências');
			case 'pkg':
			default:
				return node.pkg.latest
					? `${node.pkg.name} ${node.pkg.version} → ${node.pkg.latest}`
					: `${node.pkg.name} ${node.pkg.version}`;
		}
	}

	private static getCollapsibleState(node: TreeNode): vscode.TreeItemCollapsibleState {
		switch (node.kind) {
			case 'sectionActive':
			case 'sectionOther':
				return vscode.TreeItemCollapsibleState.Expanded;
			case 'env':
				return node.environment.isActive
					? vscode.TreeItemCollapsibleState.Expanded
					: vscode.TreeItemCollapsibleState.Collapsed;
			case 'details':
			case 'deps':
				return vscode.TreeItemCollapsibleState.Collapsed;
			default:
				return vscode.TreeItemCollapsibleState.None;
		}
	}
}

type EntropySettings = {
	excludePattern: string;
	showDependencies: boolean;
};

const DEFAULT_EXCLUDE_GLOBS = [
	'**/node_modules/**',
	'**/.git/**',
	'**/.vscode/**',
	'**/out/**',
	'**/dist/**',
	'**/__pycache__/**'
];

type RefreshOptions = {
	preserveOutdated?: boolean;
};

class EnvironmentTreeDataProvider implements vscode.TreeDataProvider<EnvironmentTreeItem> {
	private readonly _onDidChangeTreeData = new vscode.EventEmitter<EnvironmentTreeItem | undefined>();
	readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

	private environments: EnvironmentWithStatus[] = [];
	private packageCache = new Map<string, PackageInfo[]>();
	private detailsCache = new Map<string, EnvironmentDetailItem[]>();
	private outdatedCache = new Map<string, Map<string, string>>();
	private refreshInProgress = false;
	private refreshQueued = false;
	private settings: EntropySettings;
	private readonly state: vscode.Memento;
	private static readonly OUTDATED_STATE_KEY = 'entropyEnvManager.outdated';

	constructor(state: vscode.Memento) {
		this.state = state;
		this.settings = this.readSettings();
		this.restoreOutdatedFromState();
	}

	private readSettings(): EntropySettings {
		const config = vscode.workspace.getConfiguration('entropyEnvManager');
		const extraGlobs = config.get<unknown>('additionalExcludeGlobs');
		const showDependencies = config.get<boolean>('showDependenciesSection', true);

		const additional = Array.isArray(extraGlobs)
			? extraGlobs
				.filter((glob): glob is string => typeof glob === 'string')
				.map((glob) => glob.trim())
				.filter((glob) => glob.length > 0)
			: [];

		const excludeList = [...DEFAULT_EXCLUDE_GLOBS, ...additional];
		const excludePattern = `{${excludeList.join(',')}}`;

		return {
			excludePattern,
			showDependencies
		};
	}

	getTreeItem(element: EnvironmentTreeItem): vscode.TreeItem {
		return element;
	}

	getChildren(element?: EnvironmentTreeItem): Promise<EnvironmentTreeItem[]> {
		return this.getChildrenAsync(element);
	}

	private async getChildrenAsync(element?: EnvironmentTreeItem): Promise<EnvironmentTreeItem[]> {
		if (!element) {
			if (this.environments.length === 0) {
				return [new EnvironmentTreeItem({ kind: 'info', label: vscode.l10n.t('Nenhum ambiente encontrado') })];
			}

			return [
				new EnvironmentTreeItem({ kind: 'sectionActive' }),
				new EnvironmentTreeItem({ kind: 'sectionOther' })
			];
		}

		if (element.node.kind === 'sectionActive') {
			const active = this.environments.filter((e) => e.isActive);
			if (active.length === 0) {
				return [new EnvironmentTreeItem({ kind: 'info', label: vscode.l10n.t('Nenhum ambiente ativo identificado') })];
			}
			return active.map((env) => new EnvironmentTreeItem({ kind: 'env', environment: env }));
		}

		if (element.node.kind === 'sectionOther') {
			const others = this.environments.filter((e) => !e.isActive);
			if (others.length === 0) {
				return [
					new EnvironmentTreeItem({
						kind: 'info',
						label: vscode.l10n.t('Quando um outro ambiente for identificado, ele vai aparecer aqui')
					})
				];
			}
			return others.map((env) => new EnvironmentTreeItem({ kind: 'env', environment: env }));
		}

		if (element.node.kind === 'env') {
			const children = [
				new EnvironmentTreeItem({ kind: 'details', environment: element.node.environment })
			];
			if (this.settings.showDependencies) {
				children.push(new EnvironmentTreeItem({ kind: 'deps', environment: element.node.environment }));
			}
			return children;
		}

		if (element.node.kind === 'details') {
			const env = element.node.environment;
			const details = await this.getDetailsForEnvironment(env);
			if (details.length === 0) {
				return [new EnvironmentTreeItem({ kind: 'info', label: vscode.l10n.t('Nenhum detalhe disponível') })];
			}
			return details.map((item: EnvironmentDetailItem) => new EnvironmentTreeItem({ kind: 'detail', environment: env, item }));
		}

		if (element.node.kind === 'deps') {
			const env = element.node.environment;
			const pkgs = await this.getPackagesForEnvironment(env);
			if (pkgs.length === 0) {
				return [new EnvironmentTreeItem({ kind: 'info', label: vscode.l10n.t('Nenhuma dependência encontrada') })];
			}
			return pkgs.map((pkg) => new EnvironmentTreeItem({ kind: 'pkg', environment: env, pkg }));
		}

		return [];
	}

	refresh(options?: RefreshOptions): void {
		void this.refreshAsync(options);
	}

	async refreshAsync(options?: RefreshOptions): Promise<void> {
		if (this.refreshInProgress) {
			this.refreshQueued = true;
			return;
		}

		this.refreshInProgress = true;
		try {
			const discovered = await this.discoverEnvironments();
			this.environments = await this.applyActiveStatus(discovered);
			await vscode.commands.executeCommand(
				'setContext',
				'entropyEnvManager.hasActiveEnvironment',
				this.environments.some((e) => e.isActive)
			);
			this.packageCache.clear();
			this.detailsCache.clear();
			if (!options?.preserveOutdated) {
				this.outdatedCache.clear();
			}
			this._onDidChangeTreeData.fire(undefined);
		} finally {
			this.refreshInProgress = false;
			if (this.refreshQueued) {
				this.refreshQueued = false;
				await this.refreshAsync();
			}
		}
	}

	updateSettingsFromConfiguration(): void {
		this.settings = this.readSettings();
	}

	private async discoverEnvironments(): Promise<Environment[]> {
		const cfgFiles = await vscode.workspace.findFiles('**/pyvenv.cfg', this.settings.excludePattern);

		const results: Environment[] = [];
		for (const cfg of cfgFiles) {
			const rootUri = vscode.Uri.joinPath(cfg, '..');
			const pythonPath = this.getPythonPathForVenv(rootUri.fsPath);
			const pythonExists = await this.pathExists(pythonPath);
			if (!pythonExists) {
				continue;
			}

			const wf = vscode.workspace.getWorkspaceFolder(cfg);
			const name = wf ? path.relative(wf.uri.fsPath, rootUri.fsPath) || '.' : rootUri.fsPath;
			results.push({
				name,
				rootUri,
				pythonPath,
				workspaceFolderName: wf?.name
			});
		}

		results.sort((a, b) => {
			const aKey = `${a.workspaceFolderName ?? ''}/${a.name}`.toLowerCase();
			const bKey = `${b.workspaceFolderName ?? ''}/${b.name}`.toLowerCase();
			return aKey.localeCompare(bKey);
		});

		return results;
	}

	private async applyActiveStatus(environments: Environment[]): Promise<EnvironmentWithStatus[]> {
		const activeByWorkspaceFolder = await this.getActiveInterpreterPathsByWorkspaceFolder();
		return environments.map((env) => {
			const wf = vscode.workspace.getWorkspaceFolder(env.rootUri);
			const wfKey = wf?.uri.fsPath;
			const activePath = wfKey ? activeByWorkspaceFolder.get(wfKey) : undefined;
			const isActive = activePath
				? activePath === this.normalizeFsPath(env.pythonPath)
				: false;
			return {
				...env,
				isActive
			};
		});
	}

	private async getActiveInterpreterPathsByWorkspaceFolder(): Promise<Map<string, string>> {
		const map = new Map<string, string>();
		const folders = vscode.workspace.workspaceFolders;
		if (!folders || folders.length === 0) {
			return map;
		}

		for (const wf of folders) {
			const pythonConfig = vscode.workspace.getConfiguration('python', wf.uri);
			const configuredPython = pythonConfig.get<string>('defaultInterpreterPath');
			if (!configuredPython || configuredPython.trim().length === 0) {
				continue;
			}
			map.set(wf.uri.fsPath, this.normalizeFsPath(configuredPython));
		}

		return map;
	}

	private normalizeFsPath(fsPath: string): string {
		const normalized = path.normalize(fsPath);
		return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
	}

	private async getPackagesForEnvironment(env: EnvironmentWithStatus): Promise<PackageInfo[]> {
		const cacheKey = env.rootUri.fsPath;
		const cached = this.packageCache.get(cacheKey);
		if (cached) {
			return cached;
		}

		try {
			const result = await execFileAsync(env.pythonPath, ['-m', 'pip', 'list', '--format=json']);
			const stdout = (result.stdout ?? '').toString();
			const raw = JSON.parse(stdout) as Array<{ name?: unknown; version?: unknown }>;
			const outdated = this.outdatedCache.get(cacheKey);
			const pkgs: PackageInfo[] = raw
				.filter((p) => typeof p.name === 'string' && typeof p.version === 'string')
				.map((p) => {
					const name = p.name as string;
					const latest = outdated?.get(name);
					return latest
						? { name, version: p.version as string, latest }
						: { name, version: p.version as string };
				})
				.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
			this.packageCache.set(cacheKey, pkgs);
			return pkgs;
		} catch {
			return [];
		}
	}

	async updateOutdatedForEnvironment(env: Environment): Promise<Map<string, string>> {
		const cacheKey = env.rootUri.fsPath;
		const cached = this.outdatedCache.get(cacheKey);
		if (cached) {
			return cached;
		}

		const map = new Map<string, string>();
		try {
			const result = await execFileAsync(env.pythonPath, ['-m', 'pip', 'list', '--outdated', '--format=json']);
			const stdout = (result.stdout ?? '').toString();
			const raw = JSON.parse(stdout) as Array<{ name?: unknown; latest_version?: unknown }>;
			for (const item of raw) {
				if (typeof item.name === 'string' && typeof item.latest_version === 'string') {
					map.set(item.name, item.latest_version);
				}
			}
			this.outdatedCache.set(cacheKey, map);
			this.saveOutdatedToState();
			this.packageCache.delete(cacheKey);
			return map;
		} catch {
			return map;
		}
	}

	private restoreOutdatedFromState(): void {
		const raw = this.state.get<Record<string, Record<string, string>>>(EnvironmentTreeDataProvider.OUTDATED_STATE_KEY);
		if (!raw) {
			return;
		}
		for (const [envPath, packages] of Object.entries(raw)) {
			const pkgMap = new Map<string, string>();
			for (const [pkg, latest] of Object.entries(packages)) {
				pkgMap.set(pkg, latest);
			}
			this.outdatedCache.set(envPath, pkgMap);
		}
	}

	private saveOutdatedToState(): void {
		const serializable: Record<string, Record<string, string>> = {};
		for (const [envPath, map] of this.outdatedCache.entries()) {
			const inner: Record<string, string> = {};
			for (const [pkg, latest] of map.entries()) {
				inner[pkg] = latest;
			}
			serializable[envPath] = inner;
		}
		void this.state.update(EnvironmentTreeDataProvider.OUTDATED_STATE_KEY, serializable);
	}

	private async getDetailsForEnvironment(env: EnvironmentWithStatus): Promise<EnvironmentDetailItem[]> {
		const cacheKey = env.rootUri.fsPath;
		const cached = this.detailsCache.get(cacheKey);
		if (cached) {
			return cached;
		}

		const script = [
			"import sys, json, platform",
			"try:\n import pip\n pip_version = getattr(pip, '__version__', '')\nexcept Exception:\n pip_version = ''",
			"data = {",
			"  'pythonVersion': platform.python_version(),",
			"  'executable': sys.executable,",
			"  'prefix': sys.prefix,",
			"  'basePrefix': getattr(sys, 'base_prefix', ''),",
			"  'implementation': platform.python_implementation(),",
			"  'platform': platform.platform(),",
			"  'pipVersion': pip_version",
			"}",
			"print(json.dumps(data))"
		].join("\n");

		try {
			const result = await execFileAsync(env.pythonPath, ['-c', script]);
			const stdout = (result.stdout ?? '').toString();
			const raw = JSON.parse(stdout) as Record<string, unknown>;

			const items: EnvironmentDetailItem[] = [
				{ key: vscode.l10n.t('Versão do Python'), value: typeof raw.pythonVersion === 'string' ? raw.pythonVersion : '' },
				{ key: vscode.l10n.t('Executável'), value: typeof raw.executable === 'string' ? raw.executable : '' },
				{ key: vscode.l10n.t('Venv (sys.prefix)'), value: typeof raw.prefix === 'string' ? raw.prefix : '' },
				{ key: vscode.l10n.t('Base (base_prefix)'), value: typeof raw.basePrefix === 'string' ? raw.basePrefix : '' },
				{ key: vscode.l10n.t('Pip'), value: typeof raw.pipVersion === 'string' && raw.pipVersion ? raw.pipVersion : '' },
				{ key: vscode.l10n.t('Implementação'), value: typeof raw.implementation === 'string' ? raw.implementation : '' },
				{ key: vscode.l10n.t('Plataforma'), value: typeof raw.platform === 'string' ? raw.platform : '' }
			].filter((i) => i.value.trim().length > 0);

			this.detailsCache.set(cacheKey, items);
			return items;
		} catch {
			return [];
		}
	}

	private getPythonPathForVenv(venvRootFsPath: string): string {
		if (process.platform === 'win32') {
			return path.join(venvRootFsPath, 'Scripts', 'python.exe');
		}
		return path.join(venvRootFsPath, 'bin', 'python');
	}

	private async pathExists(fsPath: string): Promise<boolean> {
		try {
			await vscode.workspace.fs.stat(vscode.Uri.file(fsPath));
			return true;
		} catch {
			return false;
		}
	}
}

function resolveEnvironmentFromCommandArg(arg: unknown): Environment | undefined {
	if (!arg) {
		return undefined;
	}

	const isVscodeUri = (value: unknown): value is vscode.Uri => {
		if (value instanceof vscode.Uri) {
			return true;
		}
		if (typeof value !== 'object' || value === null) {
			return false;
		}
		const maybe = value as { scheme?: unknown; fsPath?: unknown };
		return typeof maybe.scheme === 'string' && typeof maybe.fsPath === 'string';
	};

	if (typeof arg === 'object' && arg !== null && 'node' in arg) {
		const node = (arg as { node?: unknown }).node;
		if (node && typeof node === 'object' && 'kind' in node) {
			const kind = (node as { kind?: unknown }).kind;
			if (kind === 'env' && 'environment' in (node as object)) {
				const env = (node as { environment?: unknown }).environment;
				if (env && typeof env === 'object' && env !== null && 'rootUri' in env && 'pythonPath' in env) {
					return env as Environment;
				}
			}
			if (kind === 'deps' && 'environment' in (node as object)) {
				const env = (node as { environment?: unknown }).environment;
				if (env && typeof env === 'object' && env !== null && 'rootUri' in env && 'pythonPath' in env) {
					return env as Environment;
				}
			}
			if (kind === 'pkg' && 'environment' in (node as object)) {
				const env = (node as { environment?: unknown }).environment;
				if (env && typeof env === 'object' && env !== null && 'rootUri' in env && 'pythonPath' in env) {
					return env as Environment;
				}
			}
		}
	}

	if (typeof arg === 'object' && arg !== null && 'environment' in arg) {
		const env = (arg as { environment?: unknown }).environment;
		if (env && typeof env === 'object' && env !== null && 'rootUri' in env && 'pythonPath' in env) {
			return env as Environment;
		}
	}

	if (typeof arg === 'object' && arg !== null && 'rootUri' in arg && 'pythonPath' in arg) {
		const rootUri = (arg as { rootUri?: unknown }).rootUri;
		if (isVscodeUri(rootUri)) {
			return arg as Environment;
		}
	}

	return undefined;
}

export function activate(context: vscode.ExtensionContext) {

	// This method is called when your extension is activated
	// Your extension is activated the very first time the command is executed
	console.log('Congratulations, your extension "entropy-env-manager" is now active!');

	const treeDataProvider = new EnvironmentTreeDataProvider(context.workspaceState);
	const treeView = vscode.window.createTreeView('entropyEnvManager.environments', { treeDataProvider });

	const refreshCommand = vscode.commands.registerCommand('entropy-env-manager.refreshEnvironments', () => {
		treeDataProvider.refresh();
	});

	const activateCommand = vscode.commands.registerCommand(
		'entropy-env-manager.activateEnvironment',
		async (arg?: unknown) => {
			const env = resolveEnvironmentFromCommandArg(arg);
			if (!env) {
				vscode.window.showWarningMessage(vscode.l10n.t('Nenhum ambiente selecionado.'));
				return;
			}

			const wf = vscode.workspace.getWorkspaceFolder(env.rootUri);
			if (!wf) {
				vscode.window.showWarningMessage(vscode.l10n.t('O ambiente selecionado não pertence a nenhuma pasta da workspace.'));
				return;
			}

			try {
				const pythonConfig = vscode.workspace.getConfiguration('python', wf.uri);
				await pythonConfig.update('defaultInterpreterPath', env.pythonPath, vscode.ConfigurationTarget.WorkspaceFolder);
				vscode.window.showInformationMessage(vscode.l10n.t('Ambiente ativado: {0}', env.name));
				await treeDataProvider.refreshAsync();
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				vscode.window.showErrorMessage(vscode.l10n.t('Falha ao ativar ambiente: {0}', message));
			}
		}
	);

	const deactivateCommand = vscode.commands.registerCommand('entropy-env-manager.deactivateEnvironment', async () => {
		const workspaceFolders = vscode.workspace.workspaceFolders;
		if (!workspaceFolders || workspaceFolders.length === 0) {
			vscode.window.showWarningMessage(vscode.l10n.t('Abra uma pasta ou workspace antes de desativar um ambiente.'));
			return;
		}

		let targetWorkspaceFolder: vscode.WorkspaceFolder | undefined;
		if (workspaceFolders.length === 1) {
			targetWorkspaceFolder = workspaceFolders[0];
		} else {
			const picked = await vscode.window.showQuickPick(
				workspaceFolders.map((wf) => ({
					label: wf.name,
					description: wf.uri.fsPath,
					workspaceFolder: wf
				})),
				{ placeHolder: vscode.l10n.t('Escolha a pasta onde desativar o ambiente') }
			);
			if (!picked) {
				return;
			}
			targetWorkspaceFolder = picked.workspaceFolder;
		}

		try {
			const pythonConfig = vscode.workspace.getConfiguration('python', targetWorkspaceFolder.uri);
			await pythonConfig.update('defaultInterpreterPath', undefined, vscode.ConfigurationTarget.WorkspaceFolder);
			vscode.window.showInformationMessage(vscode.l10n.t('Ambiente desativado em: {0}', targetWorkspaceFolder.name));
			await treeDataProvider.refreshAsync();
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			vscode.window.showErrorMessage(vscode.l10n.t('Falha ao desativar ambiente: {0}', message));
		}
	});

	const openActiveTerminalCommand = vscode.commands.registerCommand('entropy-env-manager.openActiveTerminal', async () => {
		const workspaceFolders = vscode.workspace.workspaceFolders;
		if (!workspaceFolders || workspaceFolders.length === 0) {
			vscode.window.showWarningMessage(vscode.l10n.t('Abra uma pasta ou workspace antes de abrir um terminal.'));
			return;
		}

		let targetWorkspaceFolder: vscode.WorkspaceFolder | undefined;
		if (workspaceFolders.length === 1) {
			targetWorkspaceFolder = workspaceFolders[0];
		} else {
			const picked = await vscode.window.showQuickPick(
				workspaceFolders.map((wf) => ({
					label: wf.name,
					description: wf.uri.fsPath,
					workspaceFolder: wf
				})),
				{ placeHolder: vscode.l10n.t('Escolha a pasta do ambiente ativo') }
			);
			if (!picked) {
				return;
			}
			targetWorkspaceFolder = picked.workspaceFolder;
		}

		const pythonConfig = vscode.workspace.getConfiguration('python', targetWorkspaceFolder.uri);
		const configuredPython = pythonConfig.get<string>('defaultInterpreterPath');
		if (!configuredPython || configuredPython.trim().length === 0) {
			vscode.window.showWarningMessage(vscode.l10n.t('Nenhum ambiente ativo identificado nesta pasta. Ative um ambiente primeiro.'));
			return;
		}

		const pythonPath = path.normalize(configuredPython);
		const binDir = path.dirname(pythonPath);
		const venvRoot = path.dirname(binDir);
		const delimiter = process.platform === 'win32' ? ';' : ':';
		const currentPath = process.env.PATH ?? '';
		const env = {
			...process.env,
			VIRTUAL_ENV: venvRoot,
			PATH: `${binDir}${delimiter}${currentPath}`
		};

		const terminal = vscode.window.createTerminal({
			name: vscode.l10n.t('Entropy ({0})', targetWorkspaceFolder.name),
			cwd: targetWorkspaceFolder.uri.fsPath,
			env
		});
		terminal.show(true);
	});

	const exportRequirementsCommand = vscode.commands.registerCommand(
		'entropy-env-manager.exportRequirements',
		async (arg?: unknown) => {
			const env = resolveEnvironmentFromCommandArg(arg);
			if (!env) {
				vscode.window.showWarningMessage(vscode.l10n.t('Nenhum ambiente selecionado.'));
				return;
			}

			const wf = vscode.workspace.getWorkspaceFolder(env.rootUri);
			const defaultDir = wf?.uri;
			const defaultUri = defaultDir ? vscode.Uri.joinPath(defaultDir, 'requirements.txt') : undefined;

			const saveUri = await vscode.window.showSaveDialog({
				saveLabel: vscode.l10n.t('Salvar requirements.txt'),
				defaultUri,
				filters: {
					[vscode.l10n.t('Texto')]: ['txt'],
					[vscode.l10n.t('Todos os arquivos')]: ['*']
				}
			});

			if (!saveUri) {
				return;
			}

			await vscode.window.withProgress(
				{
					location: vscode.ProgressLocation.Notification,
					title: vscode.l10n.t('Gerando requirements.txt'),
					cancellable: false
				},
				async () => {
					try {
						const result = await execFileAsync(env.pythonPath, ['-m', 'pip', 'freeze']);
						const content = (result.stdout ?? '').toString();
						await vscode.workspace.fs.writeFile(saveUri, Buffer.from(content, 'utf8'));
						await vscode.window.showTextDocument(saveUri, { preview: false });
					} catch (error) {
						const message = error instanceof Error ? error.message : String(error);
						vscode.window.showErrorMessage(vscode.l10n.t('Falha ao gerar requirements.txt: {0}', message));
					}
				}
			);
		}
	);

	const checkOutdatedCommand = vscode.commands.registerCommand(
		'entropy-env-manager.checkOutdatedDependencies',
		async (arg?: unknown) => {
			const env = resolveEnvironmentFromCommandArg(arg);
			if (!env) {
				vscode.window.showWarningMessage(vscode.l10n.t('Nenhum ambiente selecionado.'));
				return;
			}

			await vscode.window.withProgress(
				{
					location: vscode.ProgressLocation.Notification,
					title: vscode.l10n.t('Verificando dependências desatualizadas'),
					cancellable: false
				},
				async () => {
					try {
						await treeDataProvider.updateOutdatedForEnvironment(env);
						await treeDataProvider.refreshAsync({ preserveOutdated: true });
					} catch (error) {
						const message = error instanceof Error ? error.message : String(error);
						vscode.window.showErrorMessage(vscode.l10n.t('Falha ao checar dependências: {0}', message));
					}
				}
			);
		}
	);

	const createCommand = vscode.commands.registerCommand('entropy-env-manager.createEnvironment', async () => {
		const workspaceFolders = vscode.workspace.workspaceFolders;
		if (!workspaceFolders || workspaceFolders.length === 0) {
			vscode.window.showWarningMessage(vscode.l10n.t('Abra uma pasta ou workspace antes de criar um ambiente.'));
			return;
		}

		let targetWorkspaceFolder: vscode.WorkspaceFolder | undefined;
		if (workspaceFolders.length === 1) {
			targetWorkspaceFolder = workspaceFolders[0];
		} else {
			const picked = await vscode.window.showQuickPick(
				workspaceFolders.map((wf) => ({
					label: wf.name,
					description: wf.uri.fsPath,
					workspaceFolder: wf
				})),
				{ placeHolder: vscode.l10n.t('Escolha a pasta onde criar o ambiente') }
			);

			if (!picked) {
				return;
			}
			targetWorkspaceFolder = picked.workspaceFolder;
		}

		const envPathInput = await vscode.window.showInputBox({
			prompt: vscode.l10n.t('Caminho do ambiente (relativo à pasta do projeto ou absoluto)'),
			value: '.venv'
		});

		if (!envPathInput) {
			return;
		}

		const envFsPath = path.isAbsolute(envPathInput)
			? envPathInput
			: path.join(targetWorkspaceFolder.uri.fsPath, envPathInput);

		const pythonConfig = vscode.workspace.getConfiguration('python', targetWorkspaceFolder.uri);
		const configuredPython = pythonConfig.get<string>('defaultInterpreterPath');
		const pythonExecutable = configuredPython && configuredPython.trim().length > 0 ? configuredPython : 'python';

		await vscode.window.withProgress(
			{
				location: vscode.ProgressLocation.Notification,
				title: vscode.l10n.t('Criando ambiente virtual'),
				cancellable: false
			},
			async () => {
				try {
					await execFileAsync(pythonExecutable, ['-m', 'venv', envFsPath], {
						cwd: targetWorkspaceFolder.uri.fsPath
					});
					vscode.window.showInformationMessage(vscode.l10n.t('Ambiente criado em: {0}', envFsPath));
					await treeDataProvider.refreshAsync();
				} catch (error) {
					const message = error instanceof Error ? error.message : String(error);
					vscode.window.showErrorMessage(vscode.l10n.t('Falha ao criar ambiente: {0}', message));
				}
			}
		);
	});

	const deleteCommand = vscode.commands.registerCommand(
		'entropy-env-manager.deleteEnvironment',
		async (arg?: unknown) => {
			const env = resolveEnvironmentFromCommandArg(arg);
			if (!env) {
				vscode.window.showWarningMessage(vscode.l10n.t('Nenhum ambiente selecionado.'));
				return;
			}

			const confirmed = await vscode.window.showWarningMessage(
				vscode.l10n.t('Excluir ambiente "{0}"? Essa ação não pode ser desfeita.', env.name),
				{ modal: true },
				vscode.l10n.t('Excluir')
			);

			if (confirmed !== vscode.l10n.t('Excluir')) {
				return;
			}

			try {
				await vscode.workspace.fs.delete(env.rootUri, { recursive: true, useTrash: true });
				vscode.window.showInformationMessage(vscode.l10n.t('Ambiente excluído: {0}', env.name));
				await treeDataProvider.refreshAsync();
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				vscode.window.showErrorMessage(vscode.l10n.t('Falha ao excluir ambiente: {0}', message));
			}
		}
	);

	const helloWorldCommand = vscode.commands.registerCommand('entropy-env-manager.helloWorld', () => {
		vscode.window.showInformationMessage(vscode.l10n.t('Hello World from Entropy Env Manager!'));
	});

	const watcher = vscode.workspace.createFileSystemWatcher('**/pyvenv.cfg');
	const onWatcherEvent = () => treeDataProvider.refresh();
	watcher.onDidCreate(onWatcherEvent);
	watcher.onDidDelete(onWatcherEvent);
	watcher.onDidChange(onWatcherEvent);

	const configWatcher = vscode.workspace.onDidChangeConfiguration((e) => {
		if (e.affectsConfiguration('python.defaultInterpreterPath')) {
			treeDataProvider.refresh();
		}
		if (e.affectsConfiguration('entropyEnvManager')) {
			treeDataProvider.updateSettingsFromConfiguration();
			treeDataProvider.refresh();
		}
	});

	treeDataProvider.refresh();
	context.subscriptions.push(
		treeView,
		refreshCommand,
		activateCommand,
		deactivateCommand,
		openActiveTerminalCommand,
		exportRequirementsCommand,
		checkOutdatedCommand,
		createCommand,
		deleteCommand,
		helloWorldCommand,
		watcher,
		configWatcher
	);
}

// This method is called when your extension is deactivated
export function deactivate() { }
