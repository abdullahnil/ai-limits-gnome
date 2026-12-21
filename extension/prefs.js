import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {fileExists, readJson} from './lib/files.js';
import {
    isExpired,
    parseClaudeCredentials,
    parseCodexAuth,
    resolveClaudeCredentialsPath,
    resolveCodexAuthPath,
} from './lib/auth.js';
import {formatClock, formatPlan, setClockFormat} from './lib/model.js';
import {findAntigravityCli} from './lib/antigravity.js';
import {_, format, setTranslator} from './lib/i18n.js';

// Built on demand: the labels must be translated after setTranslator().
const windowChoices = () => [
    ['both', _('Both windows')],
    ['session', _('5-hour window')],
    ['weekly', _('Weekly window')],
    ['lowest', _('Whichever has less left')],
];
const valueChoices = () => [
    ['remaining', _('Percent left')],
    ['used', _('Percent used')],
];
const positionChoices = () => [
    ['left', _('Left')],
    ['center', _('Center')],
    ['right', _('Right')],
];
const styleChoices = () => [
    ['capsule', _('Capsule')],
    ['plain', _('Plain numbers')],
];

function comboRow(settings, key, title, subtitle, choices) {
    const row = new Adw.ComboRow({
        title,
        subtitle,
        model: Gtk.StringList.new(choices.map(([, label]) => label)),
    });

    const sync = () => {
        const index = choices.findIndex(([value]) => value === settings.get_string(key));
        row.selected = index < 0 ? 0 : index;
    };
    sync();

    row.connect('notify::selected', () => {
        const value = choices[row.selected]?.[0];
        if (value && value !== settings.get_string(key))
            settings.set_string(key, value);
    });
    settings.connect(`changed::${key}`, sync);
    return row;
}

function switchRow(settings, key, title, subtitle) {
    const row = new Adw.SwitchRow({title, subtitle});
    settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
    return row;
}

/** Text entry for a login file with a file chooser and a live status line. */
function pathRow(settings, key, title, resolvePath, parse) {
    const entry = new Adw.EntryRow({title});
    settings.bind(key, entry, 'text', Gio.SettingsBindFlags.DEFAULT);

    const browse = new Gtk.Button({
        icon_name: 'document-open-symbolic',
        valign: Gtk.Align.CENTER,
        tooltip_text: _('Choose file'),
    });
    browse.add_css_class('flat');
    browse.connect('clicked', () => {
        const dialog = new Gtk.FileDialog({title});
        dialog.open(entry.get_root(), null, (source, result) => {
            try {
                const file = source.open_finish(result);
                if (file)
                    entry.text = file.get_path();
            } catch (error) {
                // dismissed
            }
        });
    });
    entry.add_suffix(browse);

    const status = new Adw.ActionRow();
    status.add_css_class('property');

    let generation = 0;
    const update = async () => {
        const current = ++generation;
        const path = resolvePath(entry.text);
        status.title = path;
        if (!fileExists(path)) {
            status.subtitle = _('File not found');
            return;
        }
        try {
            const {data} = await readJson(path);
            const auth = parse(data);
            // Translators: "Max plan · "
            const plan = auth.plan ? format(_('%s plan · '), formatPlan(auth.plan)) : '';
            let expiry = _('no expiry information');
            if (auth.expiresAtMs !== null) {
                expiry = isExpired(auth, 0)
                    ? format(_('token expired %s (refreshed automatically when token refresh is on)'), formatClock(auth.expiresAtMs))
                    : format(_('token valid until %s'), formatClock(auth.expiresAtMs));
            }
            if (current === generation)
                status.subtitle = `${plan}${expiry}`;
        } catch (error) {
            if (current === generation)
                status.subtitle = error.message;
        }
    };
    entry.connect('changed', () => update());
    update();

    return [entry, status];
}

export default class AiLimitsPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        setTranslator(this);
        setClockFormat(new Gio.Settings({schema_id: 'org.gnome.desktop.interface'}).get_string('clock-format'));
        const settings = this.getSettings();
        const page = new Adw.PreferencesPage({title: 'AI Limits', icon_name: 'preferences-system-symbolic'});

        const look = new Adw.PreferencesGroup({title: _('Appearance')});
        look.add(comboRow(settings, 'panel-position', _('Position'), _('Where the indicator sits in the top bar'), positionChoices()));
        look.add(comboRow(settings, 'panel-style', _('Look'), _('Capsule frames each service in its colour: Claude orange, Codex silver, Antigravity blue'), styleChoices()));
        look.add(comboRow(settings, 'panel-value', _('Panel value'), _('The popup always shows percent used'), valueChoices()));
        look.add(switchRow(settings, 'color-thresholds', _('Color the numbers'), _('Green above 50% left, yellow from 20%, red below')));
        page.add(look);

        const panel = new Adw.PreferencesGroup({
            title: _('Services'),
            description: _('Which limits each service shows in the top bar. "Both windows" shows the 5-hour and the weekly number side by side.'),
        });
        panel.add(switchRow(settings, 'show-claude', _('Show Claude'), null));
        panel.add(comboRow(settings, 'claude-panel-window', _('Claude numbers'), _('Which Claude limits the panel shows'), windowChoices()));
        panel.add(switchRow(settings, 'show-codex', _('Show Codex'), null));
        panel.add(comboRow(settings, 'codex-panel-window', _('Codex numbers'), _('Which Codex limits the panel shows'), windowChoices()));
        panel.add(switchRow(settings, 'show-antigravity', _('Show Antigravity'),
            _('Off by default: reading Antigravity quota runs its command-line tool, which takes a few seconds')));
        panel.add(comboRow(settings, 'antigravity-panel-window', _('Antigravity numbers'), _('Which Antigravity limits the panel shows'), windowChoices()));
        page.add(panel);

        const refresh = new Adw.PreferencesGroup({title: _('Refresh')});
        const interval = new Adw.SpinRow({
            title: _('Refresh interval'),
            subtitle: _('Seconds between automatic updates. Opening the popup always fetches fresh data.'),
            adjustment: new Gtk.Adjustment({lower: 30, upper: 3600, step_increment: 30, page_increment: 300}),
        });
        settings.bind('refresh-interval-seconds', interval, 'value', Gio.SettingsBindFlags.DEFAULT);
        refresh.add(interval);
        const claudeInterval = new Adw.SpinRow({
            title: _('Claude refresh interval'),
            subtitle: _('Claude rate-limits frequent polling, so it is asked at most this often. "Refresh now" always asks immediately.'),
            adjustment: new Gtk.Adjustment({lower: 60, upper: 3600, step_increment: 30, page_increment: 300}),
        });
        settings.bind('claude-refresh-interval-seconds', claudeInterval, 'value', Gio.SettingsBindFlags.DEFAULT);
        refresh.add(claudeInterval);
        const antigravityInterval = new Adw.SpinRow({
            title: _('Antigravity refresh interval'),
            subtitle: _('Reading Antigravity quota starts its command-line tool, so it is asked at most this often.'),
            adjustment: new Gtk.Adjustment({lower: 60, upper: 3600, step_increment: 30, page_increment: 300}),
        });
        settings.bind('antigravity-refresh-interval-seconds', antigravityInterval, 'value', Gio.SettingsBindFlags.DEFAULT);
        refresh.add(antigravityInterval);
        refresh.add(switchRow(settings, 'auto-refresh-tokens', _('Refresh expired tokens'),
            _('Exchange the stored refresh token for a new access token and write it back to the login file, like the CLIs do. Turn it off to leave the files to the CLIs alone.')));
        page.add(refresh);

        const files = new Adw.PreferencesGroup({
            title: _('Login files'),
            description: _('Leave a field empty to use the default location.'),
        });
        for (const row of pathRow(settings, 'codex-auth-path', _('Codex auth.json'), resolveCodexAuthPath, parseCodexAuth))
            files.add(row);
        for (const row of pathRow(settings, 'claude-credentials-path', _('Claude .credentials.json'), resolveClaudeCredentialsPath, parseClaudeCredentials))
            files.add(row);

        const agy = findAntigravityCli();
        files.add(new Adw.ActionRow({
            title: _('Antigravity CLI'),
            subtitle: agy || _('agy not found in ~/.local/bin or on PATH — install it from antigravity.google'),
            css_classes: ['property'],
        }));
        page.add(files);

        window.add(page);
    }
}
