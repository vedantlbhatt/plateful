import { router, Stack as RouterStack } from 'expo-router';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Image, Pressable, Text, View } from 'react-native';
import { EmptyState } from '@/components/kinetik/empty-state';
import { Skeleton, SkeletonGroup } from '@/components/kinetik/skeleton-sweep';
import { Card, Footnote, Headline, Icon, LiveDot, Row, Stack, useTheme } from '@/components/ui';
import { alertText, ALERT_RADIUS_M, buildingName, isNearBuilding, placeLabel, tagLabel, WAVE2_DELAY_MIN } from '@/lib/buildings';
import { useBuildings } from '@/lib/customBuildings';
import { db } from '@/lib/firebase';
import { listenError, logEvent } from '@/lib/log';
import { notifyLocally } from '@/lib/notifications';
import { useSession } from '@/lib/session';
import { refreshSharedLocation, sharedLocation } from '@/lib/studentLocation';
import { sinceLabel } from '@/lib/time';
import type { Post } from '@/lib/types';
import { useNow } from '@/lib/useNow';

export default function StudentFeed() {
  const t = useTheme();
  const { profile, updateProfile } = useSession();
  const buildings = useBuildings(); // names and coordinates for organizer-added buildings
  const [posts, setPosts] = useState<Post[]>([]);
  const [loaded, setLoaded] = useState(false);
  const now = useNow(30000);
  const location = sharedLocation(profile);
  const isNear = useMemo(() => {
    const picked = profile?.buildings ?? [];
    return (building: string) => isNearBuilding(building, picked, location);
    // buildings: custom-building coordinates arrive after the first render.
  }, [profile?.buildings, location?.lat, location?.lng, location?.atMs, buildings]);

  // "Use my location" is on: refresh the saved position when the feed opens.
  useEffect(() => {
    void refreshSharedLocation(profile, updateProfile);
  }, [profile?.shareLocation]);

  // Refs so the snapshot listener sees current values without resubscribing.
  const isNearRef = useRef(isNear);
  isNearRef.current = isNear;
  const notified = useRef(new Set<string>());
  const localAlertsRef = useRef(false);
  localAlertsRef.current = Boolean(profile && !profile.pushToken && profile.alertsEnabled !== false);

  useEffect(() => {
    let first = true;
    return onSnapshot(
      query(collection(db, 'posts'), where('status', '==', 'active')),
      (snap) => {
        setPosts(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Post));
        setLoaded(true);
        // No push token (Expo Go on Android, simulator): alert on-device while the app is running,
        // in the same two waves as push. Nearby posts right away; the rest once the server
        // marks wave 2 (3 minutes in, only if plates are left).
        if (!first && localAlertsRef.current) {
          snap.docChanges().forEach((ch) => {
            const p = { id: ch.doc.id, ...ch.doc.data() } as Post;
            if (ch.type === 'removed' || notified.current.has(p.id)) return;
            const near = isNearRef.current(p.building);
            const wave = ch.type === 'added' && near ? 1 : p.wave2Status === 'sent' && !near ? 2 : null;
            if (!wave) return;
            notified.current.add(p.id);
            const body = alertText(p);
            notifyLocally(wave === 1 ? 'Free food nearby' : 'Free food, still up for grabs', body, { type: 'post_alert', postId: p.id, channel: 'local', wave });
            logEvent('alert_sent', { postId: p.id, metadata: { kind: wave === 1 ? 'new_post' : 'wave2', wave, channel: 'local', body } });
          });
        }
        first = false;
      },
      listenError('feed'),
    );
  }, []);

  // Every active post shows for everyone; nearby ones first, then newest.
  const visible = posts
    .filter((p) => p.expiresAt.toMillis() > now)
    .sort((a, b) => Number(isNear(b.building)) - Number(isNear(a.building)) || (b.createdAt?.toMillis() ?? now) - (a.createdAt?.toMillis() ?? now));

  return (
    <>
      <RouterStack.Screen
        options={{
          headerRight: () => (
            <Pressable onPress={() => router.push('/student/settings')} hitSlop={12} accessibilityRole="button" accessibilityLabel="Settings">
              <Icon name="gearshape" size={20} />
            </Pressable>
          ),
        }}
      />
      <FlatList
        style={{ backgroundColor: t.colors.background }}
        contentContainerStyle={{ padding: t.space[5], paddingTop: t.space[2], paddingBottom: t.space[10], gap: t.space[3], flexGrow: 1 }}
        contentInsetAdjustmentBehavior="automatic"
        data={loaded ? visible : []}
        keyExtractor={(p) => p.id}
        ListHeaderComponent={
          <Footnote style={{ marginBottom: t.space[2], marginLeft: t.space[1] }}>
            Pinged first within {ALERT_RADIUS_M} m of {(profile?.buildings ?? []).map((id) => buildingName(id)).join(', ')}
            {location ? ' or where you are' : ''}. Everything else after {WAVE2_DELAY_MIN} min.
          </Footnote>
        }
        ListEmptyComponent={
          loaded ? (
            <EmptyState
              style={{ marginTop: t.space[10] }}
              icon={<Icon name="fork.knife" size={22} color={t.colors.textMuted} />}
              title="No food right now"
              description={profile?.pushToken ? "We'll ping you when something goes up nearby." : 'Keep Plateful open to get alerts on this phone, or set up push in Settings.'}
            />
          ) : (
            <FeedSkeleton />
          )
        }
        renderItem={({ item }) => <PostCard post={item} now={now} near={isNear(item.building)} />}
      />
    </>
  );
}

function PostCard({ post: p, now, near }: { post: Post; now: number; near: boolean }) {
  const t = useTheme();
  const gone = p.platesLeft <= 0;
  return (
    <Pressable onPress={() => router.push({ pathname: '/student/post/[id]', params: { id: p.id } })} accessibilityRole="button" accessibilityLabel={alertText(p)}>
      {({ pressed }) => (
        <Card padded={false} style={{ opacity: pressed ? 0.85 : 1 }}>
          {p.photoUrl ? <Image source={{ uri: p.photoUrl }} style={{ width: '100%', aspectRatio: 2 }} /> : null}
          <Row gap={4} style={{ padding: t.space[4], alignItems: 'flex-start' }}>
            <Stack gap={1} style={{ flex: 1 }}>
              <Row gap={2}>
                {gone ? null : <LiveDot size={6} />}
                <Footnote>
                  served {sinceLabel(p.servedAt.toMillis(), now)}
                  {near ? ' · nearby' : ''}
                </Footnote>
              </Row>
              <Headline numberOfLines={2}>{p.food || 'Free food'}</Headline>
              <Footnote>{placeLabel(p.building, p.room, p.buildingName)}</Footnote>
              {p.tags.length ? <Footnote style={{ color: t.colors.textSubtle }}>{p.tags.map(tagLabel).join(' · ')}</Footnote> : null}
            </Stack>
            <View style={{ alignItems: 'flex-end', minWidth: 56 }}>
              <Text style={{ fontSize: 32, lineHeight: 36, fontWeight: '700', letterSpacing: -1, color: gone ? t.colors.textSubtle : t.colors.text, fontVariant: ['tabular-nums'] }}>
                {p.platesLeft}
              </Text>
              <Footnote>{gone ? 'all held' : p.platesLeft === 1 ? 'plate' : 'plates'}</Footnote>
            </View>
          </Row>
        </Card>
      )}
    </Pressable>
  );
}

function FeedSkeleton() {
  const t = useTheme();
  return (
    <SkeletonGroup>
      <Stack gap={3}>
        {[0, 1, 2].map((i) => (
          <Card key={i}>
            <Row gap={4} style={{ alignItems: 'flex-start' }}>
              <Stack gap={2} style={{ flex: 1 }}>
                <Skeleton width={90} height={12} />
                <Skeleton width="80%" height={18} />
                <Skeleton width="50%" height={12} />
              </Stack>
              <Skeleton width={40} height={32} radius={t.radius.xs} />
            </Row>
          </Card>
        ))}
      </Stack>
    </SkeletonGroup>
  );
}
