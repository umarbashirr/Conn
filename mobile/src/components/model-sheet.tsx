import { StyleSheet, Text, View } from 'react-native';
import { Check, Press } from '../motion';
import { providerName, themed, zinc } from '../theme/zinc';
import { AgentBadge } from './icons';
import { Sheet } from './ui';

// The agent (for a chat that has not started) and the model a chat runs on.
export function ModelSheet({ open, onClose, agents, provider, models, current, onAgent, onModel }: {
  open: boolean;
  onClose: () => void;
  agents: readonly string[];
  provider: string;
  models: readonly string[];
  current: string;
  onAgent: (id: string) => void;
  onModel: (name: string) => void;
}) {
  return (
    <Sheet open={open} onClose={onClose} title={agents.length > 1 ? 'Agent and model' : `${providerName(provider)} model`}>
      {agents.length > 1 ? (
        <View style={styles.agents}>
          {agents.map((id) => (
            <Press
              key={id}
              onPress={() => onAgent(id)}
              accessibilityRole="button"
              accessibilityLabel={providerName(id)}
              accessibilityState={{ selected: id === provider }}
              style={[styles.agent, id === provider && styles.agentOn]}
              scale={0.96}
            >
              <AgentBadge provider={id} size={24} />
              <Text style={[styles.agentText, id === provider && styles.agentTextOn]}>{providerName(id)}</Text>
            </Press>
          ))}
        </View>
      ) : null}
      {models.length === 0 ? (
        <Text style={styles.quiet}>{`This chat starts on ${providerName(provider)}'s own default model.`}</Text>
      ) : (
        models.map((name) => (
          <Press
            key={name}
            onPress={() => onModel(name)}
            accessibilityRole="button"
            accessibilityLabel={name}
            accessibilityState={{ selected: name === current }}
            style={styles.row}
            pressedStyle={styles.down}
            scale={0.98}
          >
            <Text style={styles.name}>{name}</Text>
            {name === current ? <Check size={18} draw={false} /> : null}
          </Press>
        ))
      )}
    </Sheet>
  );
}

const styles = themed(() => StyleSheet.create({
  agents: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
  agent: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 8,
    paddingRight: 13,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: zinc.line2,
  },
  agentOn: { backgroundColor: zinc.raisedFill, borderColor: zinc.fg3 },
  agentText: { color: zinc.fg2, fontSize: 14, fontWeight: '500' },
  agentTextOn: { color: zinc.fg, fontWeight: '700' },
  row: { minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, paddingHorizontal: 4, borderRadius: 12 },
  down: { backgroundColor: zinc.hover },
  name: { flex: 1, minWidth: 0, color: zinc.fg, fontSize: 15 },
  quiet: { color: zinc.fg2, fontSize: 13.5, lineHeight: 19, paddingVertical: 8, paddingHorizontal: 4 },
}));
