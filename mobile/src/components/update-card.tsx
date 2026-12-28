import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { haptic } from '../prefs';
import { Rise } from '../motion';
import { themed, zinc } from '../theme/zinc';
import { APP_VERSION, getUpdate, later, useUpdate } from '../update';
import { Icon } from './icons';
import { Btn } from './ui';

/* A newer Conn, at the top of Home. Once Update is tapped it says the two
   things Android asks next, since both happen outside the app. */
export function UpdateCard() {
  const { found, shown } = useUpdate();
  const [sent, setSent] = useState(false);
  if (!found || !shown) return null;
  return (
    <Rise>
      <View style={styles.card} accessibilityLiveRegion="polite">
        <View style={styles.head}>
          <View style={styles.mark}>
            <Icon name="down" size={20} color="#FFFFFF" />
          </View>
          <View style={styles.grow}>
            <Text style={styles.title}>{`Conn ${found.version} is out`}</Text>
            <Text style={styles.sub}>{sent ? 'Downloading in your browser' : `You have ${APP_VERSION}`}</Text>
          </View>
        </View>
        {sent ? (
          <Text style={styles.line}>When the download ends, open the file and tap Update. Your computer stays paired.</Text>
        ) : (
          found.highlights.slice(0, 3).map((line) => (
            <View key={line} style={styles.point}>
              <View style={styles.dot} />
              <Text style={[styles.line, styles.grow]} numberOfLines={2}>{line}</Text>
            </View>
          ))
        )}
        <View style={styles.row}>
          <Btn
            label={sent ? 'Download again' : 'Update now'}
            kind={sent ? 'plain' : 'primary'}
            wide
            onPress={() => {
              haptic.tap();
              setSent(true);
              getUpdate();
            }}
          />
          <Btn label="Later" kind="quiet" onPress={later} />
        </View>
      </View>
    </Rise>
  );
}

const styles = themed(() => StyleSheet.create({
  card: { backgroundColor: zinc.raised, borderRadius: 20, borderWidth: 1, borderColor: zinc.line2, padding: 14, gap: 9, marginTop: 6, marginBottom: 6 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  mark: { width: 40, height: 40, borderRadius: 13, backgroundColor: zinc.brand, alignItems: 'center', justifyContent: 'center' },
  grow: { flex: 1, minWidth: 0 },
  title: { color: zinc.fg, fontSize: 16.5, fontWeight: '700' },
  sub: { color: zinc.fg2, fontSize: 13, marginTop: 1 },
  point: { flexDirection: 'row', gap: 9 },
  dot: { width: 6, height: 6, borderRadius: 9, backgroundColor: zinc.brand, marginTop: 7 },
  line: { color: zinc.fg, fontSize: 14, lineHeight: 20 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
}));
