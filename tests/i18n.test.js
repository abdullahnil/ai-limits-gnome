import {_, format, ngettext, setTranslator} from '../extension/lib/i18n.js';
import {formatDuration} from '../extension/lib/model.js';
import {check, finish} from './harness.js';

check(format('%s of %d', 'a', 3.7) === 'a of 3', 'sequential placeholders, %d truncates');
check(format('%2$s before %1$s', 'a', 'b') === 'b before a', 'positional placeholders');
check(format('%d%% used', 41) === '41% used' && format('%%%d', 4) === '%4', 'escaped percent');
check(format('%s and %s', 'only') === 'only and %s', 'missing argument left visible');

check(_('Weekly') === 'Weekly' && ngettext('%d credit', '%d credits', 2) === '%d credits', 'identity before setTranslator');

const turkish = {'Weekly': 'Haftalık', '%dh %dm': '%dsa %ddk'};
setTranslator({
    gettext: message => turkish[message] ?? message,
    ngettext: (singular, plural, n) => (n === 1 ? singular : plural),
});
check(_('Weekly') === 'Haftalık', 'translator used');
check(formatDuration((2 * 3600 + 15 * 60) * 1000) === '2sa 15dk', 'durations are translated');
setTranslator(null);
check(_('Weekly') === 'Weekly', 'identity restored');

finish('i18n.test.js');
