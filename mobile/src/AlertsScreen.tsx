import { memo, useCallback, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import type { Incident, Level, Session } from './session';
import { colors } from './theme';
import { useAlerts } from './useAlerts';

const SIGNALS: Record<string, string> = { entered: 'Entered the zone', inside: 'First seen inside the zone', loitering: 'Stayed over 10 seconds', group: 'Three or more people', approaching: 'Moving toward the zone' };
const LEVELS: Record<Level, string> = { serious: 'Serious', check: 'Check', minor: 'Minor' };

const Row = memo(function Row({ item, onAcknowledge }: { item: Incident; onAcknowledge: (id: number) => Promise<void> }) {
  return (
    <View style={styles.row}>
      <View style={styles.line}>
        <Text style={[styles.level, { color: colors[item.level] }]}>{LEVELS[item.level]}</Text>
        <Text style={styles.title}>{item.class} {item.trackId} at {item.zone}</Text>
        <Text style={styles.soft}>{new Date(item.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</Text>
      </View>
      <Text style={styles.soft}>{item.signals.map((s) => SIGNALS[s] ?? s).join(', ')}. Score {item.score}.</Text>
      <View style={styles.line}>
        <Text style={[styles.soft, styles.grow]}>{item.stream}</Text>
        {item.acknowledgedAt ? <Text style={styles.soft}>Seen by {item.acknowledgedBy}</Text> : (
          <Pressable accessibilityRole="button" accessibilityLabel={`Acknowledge ${item.class} ${item.trackId}`} onPress={() => void onAcknowledge(item.id)} style={({ pressed }) => [styles.button, pressed && styles.pressed]}>
            <Text style={styles.buttonText}>Acknowledge</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
});

export function AlertsScreen({ session, onLogout }: { session: Session; onLogout: () => void }) {
  const [open, setOpen] = useState(true);
  const [pulling, setPulling] = useState(false);
  const { items, online, loading, error, waiting, load, loadMore, acknowledge, clear } = useAlerts(session, open);
  const render = useCallback(({ item }: { item: Incident }) => <Row item={item} onAcknowledge={acknowledge} />, [acknowledge]);
  const pull = async () => { setPulling(true); await load(); setPulling(false); };
  return (
    <View style={styles.fill}>
      <View style={styles.header}>
        <View style={styles.grow}>
          <Text accessibilityRole="header" style={styles.heading}>Alerts</Text>
          <Text style={styles.soft}>{online ? 'Live' : 'Reconnecting'} · {session.user?.username}</Text>
        </View>
        <Pressable accessibilityRole="button" onPress={() => void clear().then(onLogout)} style={styles.button}><Text style={styles.buttonText}>Log out</Text></Pressable>
      </View>
      <View style={styles.tabs}>
        {[true, false].map((value) => (
          <Pressable key={String(value)} accessibilityRole="tab" accessibilityState={{ selected: open === value }} onPress={() => setOpen(value)} style={[styles.tab, open === value && styles.tabOn]}>
            <Text style={open === value ? styles.tabTextOn : styles.soft}>{value ? 'Open' : 'All'}</Text>
          </Pressable>
        ))}
      </View>
      {waiting > 0 && <Text style={styles.notice}>{waiting} acknowledgement{waiting > 1 ? 's' : ''} will be sent when you are back online.</Text>}
      {error !== '' && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
      {loading && items.length === 0 ? <ActivityIndicator color={colors.accent} style={styles.spinner} /> : (
        <FlatList data={items} renderItem={render} keyExtractor={(i) => String(i.id)} onEndReached={() => void loadMore()} onEndReachedThreshold={0.5}
          maintainVisibleContentPosition={{ minIndexForVisible: 0 }} // new alerts must not move the button under a finger
          refreshControl={<RefreshControl refreshing={pulling} onRefresh={() => void pull()} tintColor={colors.accent} />}
          ListEmptyComponent={<Text style={styles.empty}>No alerts. New ones appear here by themselves.</Text>} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 }, grow: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', padding: 16, gap: 12 },
  heading: { color: colors.text, fontSize: 24, fontWeight: '700' },
  tabs: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingBottom: 12 },
  tab: { minHeight: 44, minWidth: 72, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 6 },
  tabOn: { borderColor: colors.accent }, tabTextOn: { color: colors.accent, fontWeight: '600' },
  row: { paddingHorizontal: 16, paddingVertical: 12, gap: 6, borderTopWidth: 1, borderTopColor: colors.line },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  level: { fontWeight: '700' }, title: { flex: 1, color: colors.text, fontSize: 16, fontWeight: '600' }, soft: { color: colors.soft },
  button: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 14, borderWidth: 1, borderColor: colors.line, borderRadius: 6 },
  pressed: { opacity: 0.6 }, buttonText: { color: colors.text },
  notice: { color: colors.check, paddingHorizontal: 16, paddingBottom: 8 }, error: { color: colors.serious, paddingHorizontal: 16, paddingBottom: 8 },
  empty: { color: colors.soft, padding: 24, textAlign: 'center' }, spinner: { marginTop: 40 },
});
