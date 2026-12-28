import { useEffect, useState } from 'react';
import { Linking, StyleSheet, Switch, Text, View } from 'react-native';
import { linkInfo, onLink } from '../conn-live';
import { Icon } from '../components/icons';
import { Btn, Dot, Head, Label, Rows, Screen, Sub } from '../components/ui';
import { useLink } from '../model';
import { Press } from '../motion';
import { go } from '../nav';
import { setPref, usePrefs, type Prefs } from '../prefs';
import { APP_VERSION, checkForUpdate, getUpdate, useUpdate } from '../update';
import { canNotify, turnOnNotify } from '../watch';
import { setAppearance, themed, useAppearance, zinc, type Appearance } from '../theme/zinc';

const THEMES: readonly { value: Appearance; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

function Toggle({ label, note, pref, onChange }: { label: string; note?: string; pref: keyof Prefs; onChange?: (on: boolean) => void }) {
  const prefs = usePrefs();
  return (
    <View style={styles.set}>
      <View style={styles.grow}>
        <Text style={styles.setText}>{label}</Text>
        {note ? <Text style={styles.note}>{note}</Text> : null}
      </View>
      <Switch
        value={prefs[pref]}
        onValueChange={onChange ?? ((on) => setPref(pref, on))}
        accessibilityLabel={label}
        trackColor={{ false: zinc.line2, true: zinc.working }}
        thumbColor="#FFFFFF"
      />
    </View>
  );
}

// Also where a card put away with Later is found again.
function Version() {
  const { found, checking, failed } = useUpdate();
  const [asked, setAsked] = useState(false);
  const note = found
    ? `Conn ${found.version} is out`
    : checking ? 'Checking…' : !asked ? undefined : failed ? 'Could not check. Are you online?' : 'You have the newest version';
  return (
    <View style={styles.set}>
      <View style={styles.grow}>
        <Text style={styles.setText}>{`Conn ${APP_VERSION}`}</Text>
        {note ? <Text style={styles.note}>{note}</Text> : null}
      </View>
      {found
        ? <Btn label="Update now" kind="primary" small onPress={getUpdate} />
        : <Btn label="Check for updates" kind="quiet" busy={asked && checking} onPress={() => { setAsked(true); void checkForUpdate(); }} />}
    </View>
  );
}

export function YouScreen() {
  const link = useLink();
  const appearance = useAppearance();
  const [info, setInfo] = useState(linkInfo());
  // Not only on a new phase: a link can move to another way in while it reads
  // as online throughout.
  useEffect(() => onLink(() => setInfo(linkInfo())), [link.phase]);
  const prefs = usePrefs();
  const [refused, setRefused] = useState(false);
  const notify = (on: boolean): void => {
    setPref('notifyOffered', true);
    if (!on) setPref('notify', false);
    else void turnOnNotify().then((ok) => setRefused(!ok));
  };
  const online = link.phase === 'online';
  const detail = online
    ? `Connected${info ? ` · ${info.through ? `through ${info.through}` : info.host}` : ''}`
    : link.reason || (link.phase === 'unpaired' ? 'Not paired' : 'Connecting…');

  return (
    <Screen>
      <Head key="head" bar={false} title="You" sub={<Sub>This phone and the computer it drives</Sub>}>
        <Press onPress={() => go.you(false)} accessibilityRole="button" accessibilityLabel="Close" scale={0.94} style={styles.close}>
          <Icon name="close" size={18} />
        </Press>
      </Head>

      <View key="computer">
        <Label>Computer</Label>
        <Rows>
          <View style={styles.set}>
            <Dot tone={online ? 'working' : link.phase === 'offline' ? 'failed' : 'needs'} pulse={!online && link.phase !== 'offline'} />
            <View style={styles.grow}>
              <Text style={styles.strong}>{link.computer}</Text>
              <Text style={styles.note}>{detail}</Text>
            </View>
            <Btn label="Pair again" kind="quiet" onPress={() => go.pairing(true)} />
          </View>
          {info?.folder ? (
            <View style={styles.set}>
              <Text style={styles.setText}>Folder on the link</Text>
              <Text style={styles.value} numberOfLines={1}>{info.folder}</Text>
            </View>
          ) : null}
        </Rows>
      </View>

      <View key="look">
        <Label>Look</Label>
        <Rows>
          <View style={styles.set}>
            <Text style={[styles.setText, styles.grow]}>Theme</Text>
            <View style={styles.seg} accessibilityRole="radiogroup">
              {THEMES.map((choice) => {
                const on = appearance === choice.value;
                return (
                  <Press
                    key={choice.value}
                    onPress={() => setAppearance(choice.value)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: on }}
                    accessibilityLabel={choice.label}
                    style={[styles.segBtn, on && styles.segOn]}
                  >
                    <Text style={[styles.segText, on && styles.segTextOn]}>{choice.label}</Text>
                  </Press>
                );
              })}
            </View>
          </View>
        </Rows>
      </View>

      {canNotify ? (
        <View key="told">
          <Label>Notifications</Label>
          <Rows>
            <Toggle label="Tell me when Conn needs me" note="Stays linked to your computer while the app is closed, which uses some battery" pref="notify" onChange={notify} />
            {prefs.notify ? <Toggle label="And when a chat finishes" pref="notifyDone" /> : null}
          </Rows>
          {refused && !prefs.notify ? (
            <Press onPress={() => void Linking.openSettings()} accessibilityRole="button">
              <Text style={styles.refused}>Android is not letting Conn send notifications. Tap to allow them in its settings.</Text>
            </Press>
          ) : null}
        </View>
      ) : null}

      <View key="notify">
        <Label>Feedback</Label>
        <Rows>
          <Toggle label="Haptics" note="A tap when you answer or send" pref="haptics" />
        </Rows>
      </View>

      <View key="app">
        <Label>App</Label>
        <Rows>
          <Version />
        </Rows>
      </View>
    </Screen>
  );
}

const styles = themed(() => StyleSheet.create({
  close: { width: 38, height: 38, borderRadius: 99, backgroundColor: zinc.tile, alignItems: 'center', justifyContent: 'center' },
  set: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 13, paddingHorizontal: 14, minHeight: 52 },
  grow: { flex: 1, minWidth: 0 },
  strong: { color: zinc.fg, fontWeight: '700', fontSize: 15 },
  note: { color: zinc.fg2, fontSize: 12.5, marginTop: 1 },
  setText: { color: zinc.fg, fontSize: 15 },
  refused: { color: zinc.needs, fontSize: 13, marginTop: 8, marginHorizontal: 4 },
  value: { flex: 1, textAlign: 'right', color: zinc.fg2, fontSize: 13.5 },
  seg: { flexDirection: 'row', backgroundColor: zinc.raisedFill, borderRadius: 99, padding: 3 },
  segBtn: { height: 30, paddingHorizontal: 12, borderRadius: 99, justifyContent: 'center' },
  segOn: { backgroundColor: zinc.fg },
  segText: { fontSize: 13, color: zinc.fg2 },
  segTextOn: { color: zinc.ground, fontWeight: '600' },
}));
