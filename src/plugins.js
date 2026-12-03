'use strict';
/* Plugin host. A plugin is a folder in <userData>/plugins/<name>/ with:
 *   plugin.json   { "id": "my-plugin", "name": "My plugin", "version": "1.0.0", "main": "index.js" }
 *   index.js      module.exports.activate = async (ctx) => { ... }   (optional deactivate())
 * Plugins run in the main process with full Node access, like editor extensions,
 * so only install plugins you trust. See docs/PLUGINS.md (or examples/plugins/PLUGINS.md) for the full ctx API. */
const fs = require('fs');
const path = require('path');

// plain recursive copy (works from inside app.asar, unlike fs.cpSync)
function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const name of fs.readdirSync(src)) {
    const a = path.join(src, name), b = path.join(dst, name);
    if (fs.statSync(a).isDirectory()) copyDir(a, b);
    else fs.writeFileSync(b, fs.readFileSync(a));
  }
}

class PluginHost {
  constructor({ dir, examplesDir, planner, ui, onChanged, log }) {
    this.dir = dir;
    this.examplesDir = examplesDir;
    this.planner = planner;    // { call(method, ...args) } bridged to the renderer
    this.ui = ui;              // { toast, prompt, confirm }
    this.onChanged = onChanged || (() => {});
    this.log = log || console.log;
    this.plugins = [];         // [{ id, name, version, description, status, error, mod, dir }]
    this.commands = new Map(); // id -> { id, title, pluginId, run }
    this.providers = new Map();// id -> { id, name, pluginId, chat }
    this.listeners = [];       // [{ pluginId, event, fn }]
  }

  ensureDir() {
    fs.mkdirSync(this.dir, { recursive: true });
    const readme = path.join(this.dir, 'README.txt');
    if (!fs.existsSync(readme)) {
      fs.writeFileSync(readme, [
        'Weekly Plan plugins',
        '',
        'Put each plugin in its own folder here, containing plugin.json and its main .js file.',
        'Then use the menu: ••• > Plugins > Reload plugins.',
        '',
        'Examples are in the _examples folder (folders starting with _ are ignored).',
        'To try one, move it up into this folder, e.g. _examples\\ai-assistant -> ai-assistant.',
        'Full docs: _examples\\PLUGINS.md',
        'Plugins run with full access to your computer: only install ones you trust.',
      ].join('\r\n'));
    }
    const ex = path.join(this.dir, '_examples');
    if (this.examplesDir && fs.existsSync(this.examplesDir) && !fs.existsSync(ex)) {
      try { copyDir(this.examplesDir, ex); } catch (e) { this.log('could not copy examples', e.message); }
    }
  }

  async loadAll() {
    await this.unloadAll();
    this.ensureDir();
    let entries = [];
    try { entries = fs.readdirSync(this.dir, { withFileTypes: true }).filter((d) => d.isDirectory() && !/^[_.]/.test(d.name)); } catch (_) {}
    for (const ent of entries) {
      const folder = path.join(this.dir, ent.name);
      const rec = { id: ent.name, name: ent.name, version: '', description: '', status: 'error', error: '', dir: folder, mod: null };
      try {
        const manifest = JSON.parse(fs.readFileSync(path.join(folder, 'plugin.json'), 'utf8'));
        rec.id = String(manifest.id || ent.name);
        rec.name = String(manifest.name || rec.id);
        rec.version = String(manifest.version || '');
        rec.description = String(manifest.description || '');
        if (this.plugins.some((p) => p.id === rec.id)) throw new Error('Duplicate plugin id');
        const mainFile = path.join(folder, manifest.main || 'index.js');
        delete require.cache[require.resolve(mainFile)];
        rec.mod = require(mainFile);
        if (typeof rec.mod.activate === 'function') await rec.mod.activate(this.makeContext(rec));
        rec.status = 'active';
      } catch (e) {
        rec.error = e && e.message ? e.message : String(e);
        this.log(`[plugin ${rec.id}] failed to load: ${rec.error}`);
        this.dropContributions(rec.id);
      }
      this.plugins.push(rec);
    }
    this.onChanged();
  }

  async unloadAll() {
    for (const p of this.plugins) {
      try { if (p.mod && typeof p.mod.deactivate === 'function') await p.mod.deactivate(); } catch (_) {}
    }
    this.plugins = [];
    this.commands.clear();
    this.providers.clear();
    this.listeners = [];
  }

  dropContributions(pluginId) {
    for (const [k, c] of this.commands) if (c.pluginId === pluginId) this.commands.delete(k);
    for (const [k, p] of this.providers) if (p.pluginId === pluginId) this.providers.delete(k);
    this.listeners = this.listeners.filter((l) => l.pluginId !== pluginId);
  }

  makeContext(rec) {
    const pluginId = rec.id;
    const storeFile = path.join(rec.dir, 'storage.json');
    const readStore = () => { try { return JSON.parse(fs.readFileSync(storeFile, 'utf8')); } catch (_) { return {}; } };
    return Object.freeze({
      id: pluginId,
      dir: rec.dir,
      log: (...a) => this.log(`[plugin ${pluginId}]`, ...a),
      planner: Object.freeze({
        getWeek: (week) => this.planner.call('getWeek', week),
        getToday: () => this.planner.call('getToday'),
        apply: (ops, label) => this.planner.call('apply', ops, label || rec.name),
        run: (commands) => this.planner.call('run', commands),
        outline: () => this.planner.call('outline'),
        commandsDoc: require('./ai').COMMANDS_DOC,
        opsDoc: require('./ai').OPS_DOC,
      }),
      commands: Object.freeze({
        register: ({ id, title, run }) => {
          if (!id || !title || typeof run !== 'function') throw new Error('commands.register needs { id, title, run }');
          const key = `${pluginId}.${id}`;
          this.commands.set(key, { id: key, title: String(title), pluginId, run });
          this.onChanged();
          return key;
        },
      }),
      ai: Object.freeze({
        registerProvider: ({ id, name, chat }) => {
          if (!id || typeof chat !== 'function') throw new Error('ai.registerProvider needs { id, name, chat }');
          const key = `${pluginId}.${id}`;
          this.providers.set(key, { id: key, name: String(name || id), pluginId, chat });
          this.onChanged();
          return key;
        },
      }),
      storage: Object.freeze({
        get: (k, d) => { const s = readStore(); return k in s ? s[k] : d; },
        set: (k, v) => { const s = readStore(); s[k] = v; fs.writeFileSync(storeFile, JSON.stringify(s, null, 2)); },
      }),
      ui: Object.freeze({
        toast: (msg) => this.ui.toast(String(msg)),
        prompt: (opts) => this.ui.prompt(opts || {}),
        confirm: (opts) => this.ui.confirm(opts || {}),
      }),
      on: (event, fn) => { if (typeof fn === 'function') this.listeners.push({ pluginId, event, fn }); },
    });
  }

  emit(event, payload) {
    for (const l of this.listeners) {
      if (l.event !== event) continue;
      try { const r = l.fn(payload); if (r && r.catch) r.catch((e) => this.log(`[plugin ${l.pluginId}] ${event} handler:`, e.message)); }
      catch (e) { this.log(`[plugin ${l.pluginId}] ${event} handler:`, e.message); }
    }
  }

  async runCommand(id) {
    const c = this.commands.get(id);
    if (!c) throw new Error('Unknown command');
    return c.run();
  }

  summary() {
    return {
      plugins: this.plugins.map(({ id, name, version, description, status, error }) => ({ id, name, version, description, status, error })),
      commands: [...this.commands.values()].map(({ id, title, pluginId }) => ({ id, title, pluginId })),
      providers: [...this.providers.values()].map(({ id, name, pluginId }) => ({ id, name, pluginId })),
      dir: this.dir,
    };
  }
}

module.exports = { PluginHost };
