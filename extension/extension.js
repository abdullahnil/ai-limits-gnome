import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {Http} from './lib/http.js';
import {Subprocess} from './lib/subprocess.js';
import {CodexProvider} from './lib/codex.js';
import {ClaudeProvider} from './lib/claude.js';
import {AntigravityProvider} from './lib/antigravity.js';
import {ProviderError} from './lib/provider.js';
import {resolveClaudeCredentialsPath, resolveCodexAuthPath} from './lib/auth.js';
import {newServiceState, recordResult, shouldFetch} from './lib/schedule.js';
import {_, format, setTranslator} from './lib/i18n.js';
import {
    colorFor,
    formatAgo,
    formatClock,
    formatPlan,
    formatReset,
    panelWindows,
    setClockFormat,
} from './lib/model.js';

// St.BoxLayout gained `orientation` in GNOME 48; 46 and 47 only know `vertical`.
const VERTICAL = 'orientation' in St.BoxLayout.prototype
    ? {orientation: Clutter.Orientation.VERTICAL}
    : {vertical: true};

const SERVICES = ['codex', 'claude', 'antigravity'];
// Product names, not translated.
const SERVICE_TITLES = {codex: 'Codex', claude: 'Claude', antigravity: 'Antigravity'};
const COLORS = ['green', 'yellow', 'red'];
const PANEL_PREFIX = 'ai-limits-';     // bright, for the dark top bar
const POPUP_PREFIX = 'ai-limits-pct-'; // mid tones, readable on light and dark popups
const BG_PREFIX = 'ai-limits-bg-';
const MIN_MANUAL_GAP_MS = 5000;
const STALE_OPACITY = 150;
const PANEL_MODE_SETTINGS = {
    codex: 'codex-panel-window',
    claude: 'claude-panel-window',
    antigravity: 'antigravity-panel-window',
};
const SHOW_SETTINGS = {codex: 'show-codex', claude: 'show-claude', antigravity: 'show-antigravity'};
/** Services that cost too much to poll on every tick get their own minimum gap. */
const MIN_GAP_SETTINGS = {
    claude: 'claude-refresh-interval-seconds',
    antigravity: 'antigravity-refresh-interval-seconds',
};
const PANEL_BOXES = {left: 'left', center: 'center', right: 'right'};

function windowTitle(kind) {
    return kind === 'session' ? _('5-hour') : _('Weekly');
}

/** The short tag in front of a panel number. */
function windowTag(kind) {
    if (kind === 'session') {
        // Translators: short tag in the top bar for the 5-hour window; keep it to 2–3 characters
        return _('5h');
    }
    // Translators: short tag in the top bar for the weekly window; keep it to 2–3 characters
    return _('7d');
}

function setColorClass(actor, prefix, color) {
    for (const name of COLORS)
        actor.remove_style_class_name(prefix + name);
    if (color)
        actor.add_style_class_name(prefix + color);
}

/* ---------- Top bar ---------- */

/**
 * One service in the top bar: up to two "tag number" pairs, or a single
 * status mark. In the capsule look it is a pill framed in the service's
 * colour (Claude orange, Codex silver, Antigravity blue); in the plain look
 * it is just the numbers, as in earlier versions.
 */
class PanelSegment {
    constructor(service) {
        this.actor = new St.BoxLayout({
            style_class: `ai-limits-segment ai-limits-seg-${service}`,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._slots = [];
        for (let i = 0; i < 2; i++) {
            const tag = new St.Label({style_class: 'ai-limits-tag', y_align: Clutter.ActorAlign.CENTER});
            const value = new St.Label({style_class: 'ai-limits-panel-value', y_align: Clutter.ActorAlign.CENTER});
            this.actor.add_child(tag);
            this.actor.add_child(value);
            this._slots.push({tag, value});
            if (i === 0) {
                // Between the two numbers in the plain look.
                this._dot = new St.Label({text: '·', style_class: 'ai-limits-dot-sep', y_align: Clutter.ActorAlign.CENTER});
                this.actor.add_child(this._dot);
            }
        }
    }

    /**
     * picks: panelWindows() output; mark: what to show when there is nothing
     * to pick; options: {capsule, valueMode, colors, stale, both}.
     */
    update(picks, mark, {capsule, valueMode, colors, stale, both}) {
        this.actor.opacity = stale ? STALE_OPACITY : 255;

        if (picks.length === 0) {
            const [first, second] = this._slots;
            first.tag.hide();
            first.value.text = mark.text;
            first.value.show();
            setColorClass(first.value, PANEL_PREFIX, colors ? mark.color : null);
            second.tag.hide();
            second.value.hide();
            this._dot.hide();
            return;
        }

        this._slots.forEach((slot, i) => {
            const pick = picks[i];
            if (!pick) {
                slot.tag.hide();
                slot.value.hide();
                return;
            }
            const value = valueMode === 'used' ? pick.window.usedPct : pick.window.remainingPct;
            slot.value.text = `${Math.round(value)}`;
            slot.value.show();
            setColorClass(slot.value, PANEL_PREFIX, colors ? colorFor(pick.window.remainingPct) : null);
            // Tags tell the two numbers apart, and say so when a fallback window stands in.
            slot.tag.text = windowTag(pick.kind);
            slot.tag.visible = capsule && (both || pick.fallback);
        });
        this._dot.visible = !capsule && picks.length > 1;
    }

    destroy() {
        this.actor.destroy();
        this.actor = null;
        this._slots = null;
        this._dot = null;
    }
}

/* ---------- Popup ---------- */

/** One "5-hour" / "Weekly" block: name and percent, a bar, the reset time. */
class WindowRow {
    constructor(title) {
        this.actor = new St.BoxLayout({...VERTICAL, style_class: 'ai-limits-row', x_expand: true});

        const top = new St.BoxLayout({x_expand: true});
        this._name = new St.Label({text: title, style_class: 'ai-limits-row-name', x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        this._pct = new St.Label({style_class: 'ai-limits-row-pct', y_align: Clutter.ActorAlign.CENTER});
        top.add_child(this._name);
        top.add_child(this._pct);
        this.actor.add_child(top);

        // The fill is sized from the track's laid-out width, so the stylesheet
        // and the popup decide how wide the bar is. The allocation box is read
        // rather than `width`: while the popup is closed `width` falls back to
        // the preferred width (0) and the bars would come out empty.
        this._track = new St.Widget({style_class: 'ai-limits-track', x_expand: true});
        this._fill = new St.Widget({style_class: 'ai-limits-fill'});
        this._track.add_child(this._fill);
        this._usedPct = 0;
        this._track.connect('notify::allocation', () => this._sizeFill());
        this.actor.add_child(this._track);

        this._reset = new St.Label({style_class: 'ai-limits-row-reset'});
        this.actor.add_child(this._reset);
    }

    /** The popup always reads like the official usage page: bar and number show what is used. */
    update(window, now) {
        if (!window) {
            this.actor.hide();
            return;
        }
        this.actor.show();

        const color = colorFor(window.remainingPct);
        this._usedPct = window.usedPct;
        this._sizeFill();
        setColorClass(this._fill, BG_PREFIX, color);
        // Translators: percentage of a usage window that is used, e.g. "41% used"
        this._pct.text = format(_('%d%% used'), Math.round(window.usedPct));
        setColorClass(this._pct, POPUP_PREFIX, color);
        this._reset.text = formatReset(window, now);
        this._reset.visible = this._reset.text !== '';
    }

    _sizeFill() {
        if (!this._fill)
            return;
        const trackWidth = this._track.get_allocation_box().get_width();
        const width = Math.round(trackWidth * this._usedPct / 100);
        this._fill.width = width;
        this._fill.visible = width > 0;
    }

    destroy() {
        this.actor.destroy();
        this.actor = null;
        this._track = null;
        this._fill = null;
    }
}

/** Popup card for one service. */
class ServiceCard {
    constructor(service) {
        this.actor = new St.BoxLayout({...VERTICAL, style_class: `ai-limits-card ai-limits-card-${service}`, x_expand: true});

        const header = new St.BoxLayout({style_class: 'ai-limits-card-header', x_expand: true});
        header.add_child(new St.Widget({style_class: `ai-limits-brand ai-limits-brand-${service}`, y_align: Clutter.ActorAlign.CENTER}));
        header.add_child(new St.Label({text: SERVICE_TITLES[service], style_class: 'ai-limits-card-name', y_align: Clutter.ActorAlign.CENTER}));
        header.add_child(new St.Widget({x_expand: true}));
        this._plan = new St.Label({style_class: 'ai-limits-plan', y_align: Clutter.ActorAlign.CENTER});
        header.add_child(this._plan);
        this.actor.add_child(header);

        this._rows = {session: new WindowRow(windowTitle('session')), weekly: new WindowRow(windowTitle('weekly'))};
        this.actor.add_child(this._rows.session.actor);
        this.actor.add_child(this._rows.weekly.actor);

        this._details = new St.BoxLayout({...VERTICAL, style_class: 'ai-limits-details', x_expand: true});
        this._extraRows = [];
        this.actor.add_child(this._details);

        this._message = new St.Label({style_class: 'ai-limits-error'});
        this._message.clutter_text.line_wrap = true;
        this._message.hide();
        this.actor.add_child(this._message);
    }

    update(entry, now) {
        const {usage, error} = entry;
        this._plan.text = usage ? formatPlan(usage.plan) : '';
        this._plan.visible = this._plan.text !== '';
        // Antigravity reports equal groups, each shown as a block of its own
        // instead of the main pair of rows.
        const groups = usage?.groups ?? null;
        this._rows.session.update(groups ? null : usage?.session ?? null, now);
        this._rows.weekly.update(groups ? null : usage?.weekly ?? null, now);

        this._clearDetails();
        if (groups) {
            for (const group of groups)
                this._addExtra(group, now);
            if (groups.length === 0)
                this._addDetail(_('No quota reported'), 'ai-limits-note');
        } else if (usage) {
            for (const kind of ['session', 'weekly']) {
                if (!usage[kind])
                    this._addDetail(format(_('%s window: not provided for this plan'), windowTitle(kind)), 'ai-limits-note');
            }
        }
        if (usage) {
            for (const item of usage.extra)
                this._addExtra(item, now);
            for (const note of usage.notes)
                this._addDetail(note, 'ai-limits-note');
        }
        if (!usage && !error)
            this._addDetail(entry.inflight ? _('Loading…') : _('Not updated yet'), 'ai-limits-note');

        // Transient errors (rate limit, network) are not worth a red line while
        // the last good numbers are still on screen; the footer says when we retry.
        if (error && (error.needsUser || error.kind === 'http' || !usage)) {
            this._message.text = error.message;
            this._message.show();
        } else {
            this._message.hide();
        }
    }

    _clearDetails() {
        for (const row of this._extraRows)
            row.destroy();
        this._extraRows = [];
        this._details.destroy_all_children();
    }

    destroy() {
        this._clearDetails();
        this._rows.session.destroy();
        this._rows.weekly.destroy();
        this._rows = null;
        this.actor.destroy();
        this.actor = null;
        this._details = null;
        this._message = null;
        this._plan = null;
    }

    _addDetail(text, styleClass) {
        const label = new St.Label({text, style_class: styleClass});
        label.clutter_text.line_wrap = true;
        this._details.add_child(label);
    }

    /** A model-specific limit: its name, then the same rows as the main windows. */
    _addExtra(item, now) {
        this._details.add_child(new St.Label({text: item.label, style_class: 'ai-limits-extra-name'}));
        if (item.models?.length > 0)
            this._addDetail(item.models.join(' · '), 'ai-limits-models');
        for (const kind of ['session', 'weekly']) {
            if (!item[kind])
                continue;
            const row = new WindowRow(windowTitle(kind));
            row.update(item[kind], now);
            this._details.add_child(row.actor);
            this._extraRows.push(row);
        }
    }
}

/* ---------- Indicator ---------- */

/** Panel button plus popup. Wraps a PanelMenu.Button instead of subclassing it. */
class Indicator {
    constructor(extension, settings) {
        this.button = new PanelMenu.Button(0.0, 'AI Limits');

        this._extension = extension;
        this._settings = settings;
        this._tickId = 0;

        this._panelBox = new St.BoxLayout({style_class: 'ai-limits-panel', y_align: Clutter.ActorAlign.CENTER});
        this._segments = {};
        this._separators = {};
        for (const service of SERVICES) {
            // The plain look separates services with "/", shown only when something precedes it.
            const separator = new St.Label({text: '/', style_class: 'ai-limits-sep', y_align: Clutter.ActorAlign.CENTER});
            separator.hide();
            this._separators[service] = separator;
            this._panelBox.add_child(separator);

            this._segments[service] = new PanelSegment(service);
            this._panelBox.add_child(this._segments[service].actor);
        }
        this.button.add_child(this._panelBox);

        this._buildMenu();

        this._openStateId = this.button.menu.connect('open-state-changed', (_menu, open) => {
            if (open) {
                this._extension.refresh({manual: true});
                this._startTick();
            } else {
                this._stopTick();
            }
        });
    }

    _buildMenu() {
        // Reactive so St does not mark it :insensitive (dimmed text), but with no
        // hover highlight and no activation: this is content, not a menu entry.
        const item = new PopupMenu.PopupBaseMenuItem({reactive: true, activate: false, hover: false, can_focus: false});
        item.remove_style_class_name('popup-inactive-menu-item');
        const box = new St.BoxLayout({...VERTICAL, style_class: 'ai-limits-popup', x_expand: true});

        this._cards = {};
        for (const service of SERVICES) {
            this._cards[service] = new ServiceCard(service);
            box.add_child(this._cards[service].actor);
        }

        const footer = new St.BoxLayout({style_class: 'ai-limits-footer', x_expand: true});
        this._footer = new St.Label({text: _('Not updated yet'), x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        this._footer.clutter_text.line_wrap = true;
        footer.add_child(this._footer);
        footer.add_child(new St.Label({
            text: `v${this._extension.metadata['version-name'] ?? this._extension.metadata.version}`,
            style_class: 'ai-limits-version',
            y_align: Clutter.ActorAlign.CENTER,
        }));
        box.add_child(footer);

        const menu = this.button.menu;
        item.add_child(box);
        menu.addMenuItem(item);
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const refresh = new PopupMenu.PopupMenuItem(_('Refresh now'));
        refresh.connect('activate', () => this._extension.refresh({manual: true, force: true}));
        menu.addMenuItem(refresh);

        const prefs = new PopupMenu.PopupMenuItem(_('Settings…'));
        prefs.connect('activate', () => this._extension.openPreferences());
        menu.addMenuItem(prefs);
    }

    render() {
        const state = this._extension.usageState;
        if (!state)
            return;

        const now = Date.now();
        const capsule = this._settings.get_string('panel-style') === 'capsule';
        const options = {
            capsule,
            valueMode: this._settings.get_string('panel-value'),
            colors: this._settings.get_boolean('color-thresholds'),
        };

        if (capsule) {
            this._panelBox.add_style_class_name('ai-limits-capsule');
            this._panelBox.remove_style_class_name('ai-limits-plain');
        } else {
            this._panelBox.add_style_class_name('ai-limits-plain');
            this._panelBox.remove_style_class_name('ai-limits-capsule');
        }

        let shown = 0;
        for (const service of SERVICES) {
            const show = this._settings.get_boolean(SHOW_SETTINGS[service]);
            const segment = this._segments[service];
            segment.actor.visible = show;
            this._cards[service].actor.visible = show;
            this._separators[service].visible = show && !capsule && shown > 0;
            if (!show)
                continue;
            shown++;

            const entry = state[service];
            const mode = this._settings.get_string(PANEL_MODE_SETTINGS[service]);
            const picks = panelWindows(entry.usage, mode);
            segment.update(picks, this._mark(entry), {
                ...options,
                both: mode === 'both',
                // Keep the last known numbers through transient errors, just dimmed.
                stale: picks.length > 0 && entry.error !== null,
            });
            this._cards[service].update(entry, now);
        }
        // Nothing to show at all: keep the button clickable so the settings stay reachable.
        this._panelBox.visible = shown > 0;
        if (shown === 0 && !this._emptyIcon) {
            this._emptyIcon = new St.Icon({icon_name: 'dialog-information-symbolic', style_class: 'system-status-icon'});
            this.button.add_child(this._emptyIcon);
        }
        this._emptyIcon?.set_visible(shown === 0);

        this._footer.text = this._footerText(state, now);
    }

    /** '?' needs the user (sign in, fix the path); '…' will sort itself out (rate limit, network). */
    _mark(entry) {
        if (entry.error?.needsUser)
            return {text: '?', color: 'red'};
        if (entry.error || entry.inflight)
            return {text: '…', color: null};
        return {text: '--', color: null};
    }

    _footerText(state, now) {
        const visible = SERVICES.filter(service => this._settings.get_boolean(SHOW_SETTINGS[service]));
        const parts = [];
        if (visible.some(service => state[service].inflight)) {
            parts.push(_('Updating…'));
        } else {
            const last = Math.max(0, ...visible.map(service => state[service].succeededAt));
            // Translators: "Updated 2m ago"
            parts.push(format(_('Updated %s'), formatAgo(last, now)));
        }
        for (const service of visible) {
            const entry = state[service];
            if (entry.backoffUntil <= now)
                continue;
            const when = formatClock(entry.backoffUntil, now);
            parts.push(entry.error?.kind === 'server'
                // Translators: "Claude: server trouble, retry at 18:05"
                ? format(_('%s: server trouble, retry at %s'), SERVICE_TITLES[service], when)
                // Translators: "Claude: rate limited, retry at 18:05"
                : format(_('%s: rate limited, retry at %s'), SERVICE_TITLES[service], when));
        }
        return parts.join(' · ');
    }

    _startTick() {
        this._stopTick();
        this._tickId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 10, () => {
            this.render();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopTick() {
        if (this._tickId) {
            GLib.source_remove(this._tickId);
            this._tickId = 0;
        }
    }

    destroy() {
        this._stopTick();
        if (this._openStateId) {
            this.button.menu.disconnect(this._openStateId);
            this._openStateId = 0;
        }
        for (const service of SERVICES) {
            this._cards[service].destroy();
            this._segments[service].destroy();
        }
        this._cards = null;
        this._segments = null;
        this._separators = null;
        this._footer = null;
        this._emptyIcon = null;
        this._panelBox = null;
        // Destroying the button also removes it from Main.panel.statusArea.
        this.button.destroy();
        this.button = null;
        this._extension = null;
        this._settings = null;
    }
}

/* ---------- Extension ---------- */

export default class AiLimitsExtension extends Extension {
    enable() {
        setTranslator(this);
        this._settings = this.getSettings();
        this._interface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        setClockFormat(this._interface.get_string('clock-format'));

        this._http = new Http();
        this._subprocess = new Subprocess();
        this._providers = {
            codex: new CodexProvider(this._http, {
                getPath: () => resolveCodexAuthPath(this._settings.get_string('codex-auth-path')),
                autoRefresh: () => this._settings.get_boolean('auto-refresh-tokens'),
            }),
            claude: new ClaudeProvider(this._http, {
                getPath: () => resolveClaudeCredentialsPath(this._settings.get_string('claude-credentials-path')),
                autoRefresh: () => this._settings.get_boolean('auto-refresh-tokens'),
            }),
            antigravity: new AntigravityProvider(this._subprocess),
        };

        this.usageState = {};
        for (const service of SERVICES)
            this.usageState[service] = newServiceState();
        this._timerId = 0;

        this._addIndicator();

        const refetch = () => {
            this._render();
            this.refresh({force: true});
        };
        const rerender = () => this._render();
        this._settingsIds = [
            this._settings.connect('changed::refresh-interval-seconds', () => this._schedule()),
            this._settings.connect('changed::panel-position', () => {
                this._removeIndicator();
                this._addIndicator();
            }),
            ...['claude-refresh-interval-seconds', 'antigravity-refresh-interval-seconds',
                'codex-auth-path', 'claude-credentials-path', 'auto-refresh-tokens',
                'show-codex', 'show-claude', 'show-antigravity']
                .map(key => this._settings.connect(`changed::${key}`, refetch)),
            ...['codex-panel-window', 'claude-panel-window', 'antigravity-panel-window',
                'panel-value', 'panel-style', 'color-thresholds']
                .map(key => this._settings.connect(`changed::${key}`, rerender)),
        ];
        this._interfaceId = this._interface.connect('changed::clock-format', () => {
            setClockFormat(this._interface.get_string('clock-format'));
            this._render();
        });

        this.refresh({force: true});
        this._schedule();
    }

    disable() {
        if (this._timerId) {
            GLib.source_remove(this._timerId);
            this._timerId = 0;
        }
        for (const id of this._settingsIds ?? [])
            this._settings.disconnect(id);
        this._settingsIds = null;
        if (this._interfaceId) {
            this._interface.disconnect(this._interfaceId);
            this._interfaceId = 0;
        }
        this._interface = null;

        this._removeIndicator();

        this._http?.dispose();
        this._http = null;
        this._subprocess?.dispose();
        this._subprocess = null;
        this._providers = null;
        this.usageState = null;
        this._settings = null;
        setTranslator(null);
    }

    /** Left and center go after what is already there; right goes in front, like other status icons. */
    _addIndicator() {
        const box = PANEL_BOXES[this._settings.get_string('panel-position')] ?? 'right';
        const container = {left: Main.panel._leftBox, center: Main.panel._centerBox}[box];
        this._indicator = new Indicator(this, this._settings);
        Main.panel.addToStatusArea(this.uuid, this._indicator.button,
            container ? container.get_n_children() : 0, box);
        this._render();
    }

    _removeIndicator() {
        this._indicator?.destroy();
        this._indicator = null;
    }

    _render() {
        this._indicator?.render();
    }

    _schedule() {
        if (this._timerId)
            GLib.source_remove(this._timerId);

        this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT,
            this._settings.get_int('refresh-interval-seconds'), () => {
                this.refresh();
                return GLib.SOURCE_CONTINUE;
            });
    }

    /** The service's normal interval: the global one, or its own minimum gap if that is longer. */
    _baseSeconds(service) {
        const base = this._settings.get_int('refresh-interval-seconds');
        const gap = MIN_GAP_SETTINGS[service] ? this._settings.get_int(MIN_GAP_SETTINGS[service]) : 0;
        return Math.max(base, gap);
    }

    /**
     * Ask the visible services that are due. Each one is fetched and drawn on
     * its own, so a slow Antigravity CLI does not hold back the other numbers.
     * manual: the user opened the popup — skipped when data is very fresh.
     * force:  "Refresh now" or a settings change — ignores gaps and backoff.
     */
    refresh({manual = false, force = false} = {}) {
        if (!this.usageState)
            return;

        const now = Date.now();
        if (manual && !force) {
            const last = Math.max(...SERVICES.map(service => this.usageState[service].fetchedAt));
            if (now - last < MIN_MANUAL_GAP_MS)
                return;
        }

        for (const service of SERVICES) {
            if (!this._settings.get_boolean(SHOW_SETTINGS[service]))
                continue;
            const gapSetting = MIN_GAP_SETTINGS[service];
            const minGapMs = gapSetting ? this._settings.get_int(gapSetting) * 1000 : 0;
            if (shouldFetch(this.usageState[service], {now, force, minGapMs}))
                this._fetch(service);
        }
    }

    async _fetch(service) {
        const entry = this.usageState[service];
        entry.inflight = true;
        this._render();

        let result;
        try {
            result = {usage: await this._providers[service].fetch()};
        } catch (error) {
            result = {error: ProviderError.from(error)};
        }

        if (this.usageState?.[service] !== entry)
            return; // disabled (or re-enabled) while the request was in flight

        recordResult(entry, result, {now: Date.now(), baseSeconds: this._baseSeconds(service)});
        if (result.error) {
            // Log a given failure once; the popup keeps showing it either way.
            if (entry.loggedError !== result.error.message)
                console.warn(`[AI Limits] ${service}: ${result.error.message}`);
            entry.loggedError = result.error.message;
        }
        this._render();
    }
}
