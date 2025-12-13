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

class EnvironmentTreeItem extends vscode.TreeItem {
	readonly environment?: Environment;

	constructor(label: string, environment?: Environment) {
		super(label, vscode.TreeItemCollapsibleState.None);
		this.environment = environment;
		this.contextValue = environment ? 'environment' : 'info';
		this.description = environment?.pythonPath;
		this.iconPath = environment ? new vscode.ThemeIcon('python') : new vscode.ThemeIcon('info');
		this.command = environment
			? {
				title: 'Ativar ambiente',
				command: 'entropy-env-manager.activateEnvironment',
				arguments: [environment]
			}
			: undefined;
	}
}

class EnvironmentTreeDataProvider implements vscode.TreeDataProvider<EnvironmentTreeItem> {
	private readonly _onDidChangeTreeData = new vscode.EventEmitter<EnvironmentTreeItem | undefined>();
	readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

	private environments: Environment[] = [];
	private refreshInProgress = false;
	private refreshQueued = false;

	getTreeItem(element: EnvironmentTreeItem): vscode.TreeItem {
		return element;
	}

	getChildren(element?: EnvironmentTreeItem): Promise<EnvironmentTreeItem[]> {
		if (element) {
			return Promise.resolve([]);
		}

		if (this.environments.length === 0) {
			return Promise.resolve([new EnvironmentTreeItem('Nenhum ambiente encontrado')]);
		}

		const items = this.environments.map((env) => {
			const label = env.workspaceFolderName ? `${env.workspaceFolderName}: ${env.name}` : env.name;
			return new EnvironmentTreeItem(label, env);
		});

		return Promise.resolve(items);
	}

	refresh(): void {
		void this.refreshAsync();
	}

	async refreshAsync(): Promise<void> {
		if (this.refreshInProgress) {
			this.refreshQueued = true;
			return;
		}

		this.refreshInProgress = true;
		try {
			this.environments = await this.discoverEnvironments();
			this._onDidChangeTreeData.fire(undefined);
		} finally {
			this.refreshInProgress = false;
			if (this.refreshQueued) {
				this.refreshQueued = false;
				await this.refreshAsync();
			}
		}
	}

	private async discoverEnvironments(): Promise<Environment[]> {
		const exclude = '{**/node_modules/**,**/.git/**,**/.vscode/**,**/out/**,**/dist/**,**/__pycache__/**}';
		const cfgFiles = await vscode.workspace.findFiles('**/pyvenv.cfg', exclude);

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

	const treeDataProvider = new EnvironmentTreeDataProvider();
	const treeView = vscode.window.createTreeView('entropyEnvManager.environments', { treeDataProvider });

	const refreshCommand = vscode.commands.registerCommand('entropy-env-manager.refreshEnvironments', () => {
		treeDataProvider.refresh();
	});

	const activateCommand = vscode.commands.registerCommand(
		'entropy-env-manager.activateEnvironment',
		async (arg?: unknown) => {
			const env = resolveEnvironmentFromCommandArg(arg);
			if (!env) {
				vscode.window.showWarningMessage('Nenhum ambiente selecionado.');
				return;
			}

			const wf = vscode.workspace.getWorkspaceFolder(env.rootUri);
			if (!wf) {
				vscode.window.showWarningMessage('O ambiente selecionado não pertence a nenhuma pasta da workspace.');
				return;
			}

			try {
				const pythonConfig = vscode.workspace.getConfiguration('python', wf.uri);
				await pythonConfig.update('defaultInterpreterPath', env.pythonPath, vscode.ConfigurationTarget.WorkspaceFolder);
				vscode.window.showInformationMessage(`Ambiente ativado: ${env.name}`);
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				vscode.window.showErrorMessage(`Falha ao ativar ambiente: ${message}`);
			}
		}
	);

	const createCommand = vscode.commands.registerCommand('entropy-env-manager.createEnvironment', async () => {
		const workspaceFolders = vscode.workspace.workspaceFolders;
		if (!workspaceFolders || workspaceFolders.length === 0) {
			vscode.window.showWarningMessage('Abra uma pasta ou workspace antes de criar um ambiente.');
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
				{ placeHolder: 'Escolha a pasta onde criar o ambiente' }
			);

			if (!picked) {
				return;
			}
			targetWorkspaceFolder = picked.workspaceFolder;
		}

		const envPathInput = await vscode.window.showInputBox({
			prompt: 'Caminho do ambiente (relativo à pasta do projeto ou absoluto)',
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
				title: 'Criando ambiente virtual',
				cancellable: false
			},
			async () => {
				try {
					await execFileAsync(pythonExecutable, ['-m', 'venv', envFsPath], {
						cwd: targetWorkspaceFolder.uri.fsPath
					});
					vscode.window.showInformationMessage(`Ambiente criado em: ${envFsPath}`);
					await treeDataProvider.refreshAsync();
				} catch (error) {
					const message = error instanceof Error ? error.message : String(error);
					vscode.window.showErrorMessage(`Falha ao criar ambiente: ${message}`);
				}
			}
		);
	});

	const helloWorldCommand = vscode.commands.registerCommand('entropy-env-manager.helloWorld', () => {
		vscode.window.showInformationMessage('Hello World from Entropy Env Manager!');
	});

	const watcher = vscode.workspace.createFileSystemWatcher('**/pyvenv.cfg');
	const onWatcherEvent = () => treeDataProvider.refresh();
	watcher.onDidCreate(onWatcherEvent);
	watcher.onDidDelete(onWatcherEvent);
	watcher.onDidChange(onWatcherEvent);

	treeDataProvider.refresh();
	context.subscriptions.push(treeView, refreshCommand, activateCommand, createCommand, helloWorldCommand, watcher);
}

// This method is called when your extension is deactivated
export function deactivate() { }
