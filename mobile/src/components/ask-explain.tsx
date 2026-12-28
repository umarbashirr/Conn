import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { firstLines, type Explain } from '../explain';
import { mono, themed, zinc } from '../theme/zinc';
import { Icon } from './icons';

/* What a request will do, on every card with an Allow: Conn's own lines with
   the serious ones marked, then the agent's words as the agent's, then why the
   mode stopped it. */
export function AskExplain({ explain, name }: { explain: Explain; name: string }) {
  const [all, setAll] = useState(false);
  const few = firstLines(explain.lines);
  return (
    <View style={styles.box}>
      {(all ? explain.lines : few).map((line) => (
        <View key={line.text} style={styles.line}>
          {line.mark ? (
            <View style={styles.icon} accessibilityLabel={line.mark === 'serious' ? 'Look at this closely' : 'Conn cannot tell'}>
              <Icon name={line.mark === 'serious' ? 'warning' : 'unknown'} size={15} color={line.mark === 'serious' ? zinc.needs : zinc.fg3} />
            </View>
          ) : explain.lines.length > 1 ? <View style={styles.dot} /> : null}
          <Text style={styles.text}>{line.text}</Text>
        </View>
      ))}
      {few.length < explain.lines.length ? (
        <Text style={styles.more} accessibilityRole="button" onPress={() => setAll(!all)}>
          {all ? 'Show fewer steps' : `Show all ${explain.lines.length} steps`}
        </Text>
      ) : null}
      {explain.says ? <Text style={styles.says}>{explain.by ?? name} says: “{explain.says}”</Text> : null}
      {explain.why ? <Text style={styles.why}>{explain.why}</Text> : null}
    </View>
  );
}

// The exact command or file. A long one opens with a tap, so all of it can be
// read before it is allowed.
export function Exact({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Text style={styles.exact} numberOfLines={open ? undefined : 3} accessibilityHint="Shows all of it" onPress={() => setOpen(!open)}>
      {text}
    </Text>
  );
}

const styles = themed(() => StyleSheet.create({
  box: { gap: 6, marginBottom: 12 },
  line: { flexDirection: 'row', gap: 8 },
  icon: { marginTop: 2 },
  dot: { width: 4, height: 4, borderRadius: 2, backgroundColor: zinc.fg3, marginTop: 8, marginHorizontal: 5.5 },
  text: { flex: 1, color: zinc.fg, fontSize: 14, lineHeight: 19 },
  more: { color: zinc.fg3, fontSize: 13, paddingVertical: 4 },
  says: { color: zinc.fg2, fontSize: 13.5, lineHeight: 18 },
  why: { color: zinc.needs, fontSize: 12.5 },
  exact: { fontFamily: mono, fontSize: 12.5, color: zinc.fg2 },
}));
