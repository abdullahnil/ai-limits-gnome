UUID    := ai-limits@abdullahnil.github.io
EXT_DIR := $(HOME)/.local/share/gnome-shell/extensions/$(UUID)
SRC     := $(CURDIR)/extension

.PHONY: schemas locale pot install uninstall enable disable pack test lint check logs nested prefs

DOMAIN  := ai-limits
PO      := $(wildcard po/*.po)
JS      := extension/extension.js extension/prefs.js $(wildcard extension/lib/*.js)

schemas:
	glib-compile-schemas --strict $(SRC)/schemas

# Compile the translations into extension/locale/ for `make install`
# (`make pack` lets gnome-extensions compile them from po/).
locale:
	@for po in $(PO); do \
		lang=$$(basename $$po .po); \
		mkdir -p $(SRC)/locale/$$lang/LC_MESSAGES; \
		msgfmt --check -o $(SRC)/locale/$$lang/LC_MESSAGES/$(DOMAIN).mo $$po; \
	done

# Refresh po/ai-limits.pot from the sources and merge it into every translation.
pot:
	xgettext --from-code=UTF-8 --language=JavaScript --keyword=_ --keyword=ngettext:1,2 \
		--add-comments=Translators --package-name=$(DOMAIN) \
		--msgid-bugs-address=https://github.com/abdullahnil/ai-limits-gnome/issues \
		-o po/$(DOMAIN).pot $(JS)
	@for po in $(PO); do msgmerge --quiet --update --backup=none $$po po/$(DOMAIN).pot; done

# Symlink the source tree into the user extension directory (for development).
install: schemas locale
	mkdir -p $(dir $(EXT_DIR))
	rm -rf $(EXT_DIR)
	ln -s $(SRC) $(EXT_DIR)
	@echo "Installed as symlink: $(EXT_DIR)"
	@echo "Log out and back in (Wayland), then: make enable"

uninstall:
	rm -rf $(EXT_DIR)

enable:
	gnome-extensions enable $(UUID)

disable:
	gnome-extensions disable $(UUID)

prefs:
	gnome-extensions prefs $(UUID)

# Build the zip that extensions.gnome.org expects.
pack:
	mkdir -p dist
	gnome-extensions pack $(SRC) --force \
		--extra-source=lib \
		--extra-source=LICENSE \
		--podir=$(CURDIR)/po \
		--out-dir=dist
	@ls -l dist/$(UUID).shell-extension.zip

test:
	@for t in tests/*.test.js; do gjs -m $$t || exit 1; done

# ESLint 9 with the flat config in eslint.config.js; npx fetches it, nothing is added to the tree.
lint:
	npx --yes eslint@9.39.1 extension tests

# Everything CI runs.
check: test lint
	glib-compile-schemas --strict --dry-run $(SRC)/schemas
	@for po in $(PO); do msgfmt --check -o /dev/null $$po || exit 1; done

logs:
	journalctl -f -o cat /usr/bin/gnome-shell

# Run a nested GNOME Shell for quick manual testing without logging out.
# GNOME 49 replaced --nested with --devkit (needs the mutter devkit package).
nested:
	@if gnome-shell --help 2>&1 | grep -q -- --devkit; then flag=--devkit; else flag=--nested; fi; \
	MUTTER_DEBUG_DUMMY_MODE_SPECS=1600x900 dbus-run-session -- gnome-shell $$flag --wayland

# Copy the current source into a fresh directory and print a Looking Glass
# command that swaps the running extension for it without logging out.
# (GNOME caches ES modules per path, so a reload needs a new path.)
snapshot: schemas
	@n=$$(date +%s); d=$(CURDIR)/.reload/$$n/$(UUID); mkdir -p $$d; cp -r $(SRC)/. $$d/; \
	echo "Alt+F2 → lg → Evaluator, paste:"; echo; \
	echo "const u='$(UUID)', M=Main.extensionManager; if (M.lookup(u)) await M.unloadExtension(M.lookup(u)); await M.loadExtension(M.createExtensionObject(u, Gio.File.new_for_path('$$d'), 2)); M.lookup(u).state"

# Swap the running extension for the current source without logging out.
# Needs Looking Glass "Unsafe Mode" (Alt+F2 → lg → Flags) for org.gnome.Shell.Eval.
reload: snapshot
	@if [ "$$(gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell \
	          --method org.gnome.Shell.Eval 'true' 2>/dev/null | cut -d, -f1)" != "(true" ]; then \
	  echo "Looking Glass unsafe mode is off, so the running shell cannot be asked to reload."; \
	  echo "Turn it on (Alt+F2 -> lg -> Flags -> Unsafe Mode) or log out and back in."; \
	  exit 1; \
	fi; \
	d=$$(ls -dt $(CURDIR)/.reload/*/$(UUID) | head -1); \
	gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell --method org.gnome.Shell.Eval \
	  "const u='$(UUID)', M=Main.extensionManager; const old=M.lookup(u); (old ? M.unloadExtension(old) : Promise.resolve()).then(() => { M._unloadedExtensions.delete(u); return M.loadExtension(M.createExtensionObject(u, Gio.File.new_for_path('$$d'), 2)); }).then(() => log('$(UUID) reloaded, state ' + M.lookup(u).state)).catch(e => logError(e, '$(UUID) reload failed')); 'reloading'"; \
	sleep 5; gnome-extensions info $(UUID) | grep -E "State|Error"; \
	echo "loaded version: $$(gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell \
	  --method org.gnome.Shell.Eval "Main.extensionManager.lookup('$(UUID)')?.metadata['version-name'] ?? 'none'" \
	  | grep -oE '[0-9]+[.][0-9]+[.][0-9]+|none')"
