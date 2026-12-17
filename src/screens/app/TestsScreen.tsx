import { colors } from '../../theme';
import { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import { CompositeScreenProps } from '@react-navigation/native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import axios from 'axios';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  RefreshControl,
  SectionList,
  SectionListRenderItem,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { FormBanner } from '../../components/FormBanner';
import { PaywallModal } from '../../components/PaywallModal';
import { PrimaryButton } from '../../components/PrimaryButton';
import { useAuth } from '../../context/AuthContext';
import {
  AppStackParamList,
  AppTabParamList,
} from '../../navigation/AppNavigator';
import { api, extractErrorMessage } from '../../services/api';
import type {
  CatalogModule,
  CatalogSubject,
  CatalogTest,
  QuotaExceededPayload,
  TestsCatalogResponse,
} from '../../types';
import { formatDuration, formatPrice } from '../../utils/format';

type Props = CompositeScreenProps<
  BottomTabScreenProps<AppTabParamList, 'Tests'>,
  NativeStackScreenProps<AppStackParamList>
>;

interface TestSection {
  key: string;
  title: string;
  module: CatalogModule;
  data: CatalogTest[];
}

export default function TestsScreen({ navigation }: Props) {
  const { user, isGuest, logout } = useAuth();
  const [subjects, setSubjects] = useState<CatalogSubject[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checkingId, setCheckingId] = useState<number | null>(null);
  const [paywall, setPaywall] = useState<{
    test: CatalogTest;
    module: CatalogModule;
  } | null>(null);

  const fetchCatalog = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const { data } = await api.get<TestsCatalogResponse>('/tests');
      setSubjects(data.subjects ?? []);
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    // The catalog is public (BRD guest browsing): it loads with or without
    // a token. Guests get remaining_quota: 2 from the API.
    fetchCatalog();
  }, [fetchCatalog]);

  // IELTS-only app: the four IELTS modules are the categories. Empty
  // modules still render (with a "No tests yet" footer) so students see
  // the full Listening / Reading / Writing / Speaking structure.
  const sections: TestSection[] = useMemo(() => {
    const list: TestSection[] = [];
    for (const subject of subjects) {
      for (const module of subject.modules) {
        list.push({
          key: `module-${module.id}`,
          title: module.name,
          module,
          data: module.tests,
        });
      }
    }
    return list;
  }, [subjects]);

  const handleTestPress = async (test: CatalogTest, module: CatalogModule) => {
    // Unregistered visitors can browse but not start: prompt signup.
    // (Guests have no token, so the access check below would only 401.)
    if (isGuest) {
      Alert.alert(
        'Sign Up to Start',
        'Create a free account in 30 seconds to start your 2 free practice tests for this module and save your score.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Create Account / Log In',
            onPress: () => {
              // Exits guest mode -> RootNavigator shows the Auth stack.
              void logout();
            },
          },
        ],
      );
      return;
    }

    if (checkingId !== null) return;
    setCheckingId(test.id);
    try {
      // 200: accessible (free, entitled, retake, or allowance left).
      // 403 quota_exceeded: pay/enroll paywall below.
      await api.get(`/tests/${test.id}`);
      navigation.navigate('TestRunner', { testId: test.id, title: test.title });
    } catch (e) {
      if (
        axios.isAxiosError(e) &&
        e.response?.status === 403 &&
        (e.response.data as QuotaExceededPayload)?.error === 'quota_exceeded'
      ) {
        setPaywall({ test, module });
      } else {
        Alert.alert('Could not open test', extractErrorMessage(e));
      }
    } finally {
      setCheckingId(null);
    }
  };

  const handleUnlocked = () => {
    const current = paywall;
    setPaywall(null);
    if (current) {
      // The purchase granted an entitlement, so re-running the access check
      // now opens the TestRunner instead of the paywall.
      void handleTestPress(current.test, current.module);
    }
  };

  const renderTestCard: SectionListRenderItem<CatalogTest, TestSection> = ({
    item: test,
    section,
  }) => {
    const checking = checkingId === test.id;
    return (
      <TouchableOpacity
        style={styles.card}
        onPress={() => handleTestPress(test, section.module)}
        disabled={checking}
        activeOpacity={0.7}
      >
        <View style={styles.cardTop}>
          <Text style={styles.cardTitle} numberOfLines={2}>
            {test.title}
          </Text>
          {checking ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <Text style={styles.chevron}>›</Text>
          )}
        </View>
        <Text style={styles.cardMeta}>
          {formatDuration(test.timed, test.duration_minutes)} ·{' '}
          {test.question_count} question{test.question_count === 1 ? '' : 's'}
        </Text>
        <View style={styles.badgeRow}>
          {test.is_free ? (
            <View style={[styles.badge, styles.badgeFree]}>
              <Text style={[styles.badgeText, styles.badgeTextFree]}>
                Free Practice
              </Text>
            </View>
          ) : (
            <View style={[styles.badge, styles.badgePaid]}>
              <Text style={[styles.badgeText, styles.badgeTextPaid]}>
                Paid Mock
              </Text>
            </View>
          )}
          {!test.is_free && test.price != null ? (
            <Text style={styles.price}>{formatPrice(test.price)}</Text>
          ) : null}
        </View>
      </TouchableOpacity>
    );
  };

  const renderSectionHeader = ({ section }: { section: TestSection }) => (
    <View style={styles.sectionHeader}>
      <Text style={styles.sectionTitle}>{section.title}</Text>
      <View style={styles.quotaPill}>
        <Text style={styles.quotaText}>
          {section.module.remaining_quota} free test
          {section.module.remaining_quota === 1 ? '' : 's'} left
        </Text>
      </View>
    </View>
  );

  if (loading) {
    return (
      <View style={styles.root}>
        <View style={{ height: 16 }} />
        {[0, 1, 2].map((i) => (
          <View key={i} style={styles.skeletonCard}>
            <View style={styles.skeletonLine} />
            <View style={[styles.skeletonLine, styles.skeletonLineShort]} />
          </View>
        ))}
        <ActivityIndicator
          style={styles.loader}
          size="large"
          color={colors.primary}
        />
      </View>
    );
  }

  if (error && subjects.length === 0) {
    return (
      <View style={styles.center}>
        <Text style={styles.title}>Couldn't load tests</Text>
        <FormBanner kind="error" message={error} />
        <View style={styles.retryButton}>
          <PrimaryButton title="Retry" onPress={() => fetchCatalog()} />
        </View>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      {error ? (
        <View style={styles.inlineError}>
          <FormBanner kind="error" message={error} />
        </View>
      ) : null}
      <SectionList
        sections={sections}
        keyExtractor={(item) => `test-${item.id}`}
        renderItem={renderTestCard}
        renderSectionHeader={renderSectionHeader}
        renderSectionFooter={({ section }) =>
          section.data.length === 0 ? (
            <View style={styles.emptyModule}>
              <Text style={styles.emptyModuleText}>No tests yet</Text>
            </View>
          ) : null
        }
        contentContainerStyle={styles.listContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => fetchCatalog(true)}
            colors={[colors.primary]}
          />
        }
        ListEmptyComponent={
          <View style={styles.center}>
            <Text style={styles.subtitle}>No tests available yet.</Text>
          </View>
        }
      />
      <PaywallModal
        visible={paywall !== null}
        test={paywall?.test ?? null}
        moduleName={paywall?.module.name ?? ''}
        allowance={user?.is_enrolled ? 5 : 2}
        onUnlocked={handleUnlocked}
        onDismiss={() => setPaywall(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.surface,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    backgroundColor: colors.surface,
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
    color: colors.ink,
    marginBottom: 12,
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 15,
    color: colors.text,
    textAlign: 'center',
  },
  retryButton: {
    width: '100%',
    maxWidth: 240,
    marginTop: 8,
  },
  loader: {
    marginTop: 24,
  },
  inlineError: {
    paddingHorizontal: 16,
  },
  listContent: {
    paddingHorizontal: 16,
    paddingBottom: 24,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    backgroundColor: colors.surface,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.ink,
    flex: 1,
  },
  quotaPill: {
    borderRadius: 20,
    paddingHorizontal: 10,
    paddingVertical: 4,
    backgroundColor: '#FDEBC8',
    marginLeft: 8,
  },
  quotaText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.ink,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
  },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.ink,
    flex: 1,
    marginRight: 8,
  },
  chevron: {
    fontSize: 22,
    color: '#79747E',
  },
  cardMeta: {
    fontSize: 13,
    color: colors.text,
    marginBottom: 10,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  badge: {
    borderRadius: 20,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  badgeFree: {
    backgroundColor: '#E8F5E9',
  },
  badgePaid: {
    backgroundColor: '#FDEBC8',
  },
  badgeText: {
    fontSize: 12,
    fontWeight: '600',
  },
  badgeTextFree: {
    color: '#1B5E20',
  },
  badgeTextPaid: {
    color: colors.primaryDark,
  },
  price: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.ink,
    marginLeft: 10,
  },
  emptyModule: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
  },
  emptyModuleText: {
    fontSize: 14,
    color: colors.text,
  },
  skeletonCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 16,
    marginHorizontal: 16,
    marginBottom: 12,
  },
  skeletonLine: {
    height: 16,
    borderRadius: 8,
    backgroundColor: '#EFE6D8',
    marginBottom: 8,
  },
  skeletonLineShort: {
    width: '60%',
    marginBottom: 0,
  },
});
