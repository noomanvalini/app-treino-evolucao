'use client';

import React, { useEffect, useState, useRef, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { collection, query, where, getDocs, addDoc, updateDoc, deleteDoc, doc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/context/AuthContext';
import { usePalette } from '@/context/PaletteContext';
import {
  PREDEFINED_EXERCISES,
  MUSCLE_GROUPS,
  getExerciseGuide,
  normalizeExerciseName,
  resolveExerciseMigration
} from '@/data/exercises';
import { fetchAndEnsureSavedWorkouts } from '@/data/defaultWorkouts';
import {
  Play,
  Pause,
  Plus,
  Trash2,
  Check,
  Dumbbell,
  Clock,
  Flame,
  AlertCircle,
  ChevronRight,
  X,
  Search,
  Sparkles,
  Loader2,
  Info,
  Bookmark,
  FolderDown,
  Save,
  Trophy,
  Pencil,
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  ArrowDown,
  RotateCcw
} from 'lucide-react';

interface WorkoutSet {
  id: string;
  setNumber: number;
  cargaKg: number | '';
  reps: number | '';
  completed: boolean;
  previousRef?: string;
}

interface ActiveExercise {
  id: string; // unique instance id in this workout
  exerciseId: string; // id from PREDEFINED_EXERCISES or custom exercises
  nomeExercicio: string;
  muscleGroup: string;
  thumbnailUrl?: string;
  gifUrl?: string;
  description?: string;
  sets: WorkoutSet[];
}

interface SavedWorkoutTemplate {
  id: string;
  userId: string;
  title: string;
  muscleGroups: string[];
  exercises: {
    exerciseId: string;
    nomeExercicio: string;
    muscleGroup: string;
    thumbnailUrl?: string;
    gifUrl?: string;
    description?: string;
    sets: {
      setNumber: number;
      cargaKg: number | '';
      reps: number | '';
    }[];
  }[];
  createdAt?: any;
}

interface AvailableExercise {
  id: string;
  nomeExercicio: string;
  muscleGroup: string;
  thumbnailUrl?: string;
  gifUrl?: string;
  description?: string;
}

const REST_PRESETS = [
  { label: '1:00', seconds: 60 },
  { label: '1:30', seconds: 90 },
  { label: '2:00', seconds: 120 },
  { label: '3:00', seconds: 180 }
];

function ActiveWorkoutComponent() {
  const { user, loading: authLoading } = useAuth();
  const { isContrast } = usePalette();
  const router = useRouter();
  const searchParams = useSearchParams();

  // Workout Metadata
  const [workoutTitle, setWorkoutTitle] = useState('Treino de Hoje');
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const titleInputRef = useRef<HTMLInputElement | null>(null);

  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [isTimerPaused, setIsTimerPaused] = useState(false);
  const [isWorkoutStarted, setIsWorkoutStarted] = useState(false);
  const [exercises, setExercises] = useState<ActiveExercise[]>([]);
  const [activeExerciseId, setActiveExerciseId] = useState<string | null>(null);
  const [isInitialized, setIsInitialized] = useState(false);

  // Accurate wall-clock timing states & refs
  const accumulatedSecondsRef = useRef(0);
  const lastResumeTimeRef = useRef<number | null>(null);
  const isWorkoutStartedRef = useRef(false);
  const isTimerPausedRef = useRef(false);
  const isFinishedRef = useRef(false);
  const [isWorkoutCompleted, setIsWorkoutCompleted] = useState(false);

  // Inline Rest Timer State (Floating Dock Pill instead of blocking modal)
  const [restDuration, setRestDuration] = useState(90);
  const [isRestActive, setIsRestActive] = useState(false);
  const [restRemainingSecs, setRestRemainingSecs] = useState(90);
  const restEndTimeRef = useRef<number | null>(null);

  // Interactive Focus Mode State (Executing -> Resting with Weight/Reps -> Next Set / Exercise Done)
  const [focusPhase, setFocusPhase] = useState<'executing' | 'resting' | 'exercise_done'>('executing');
  const [currentSetSeconds, setCurrentSetSeconds] = useState(0);
  const [activeSecondsTotal, setActiveSecondsTotal] = useState(0);
  const [restSecondsTotal, setRestSecondsTotal] = useState(0);
  const [restingSetId, setRestingSetId] = useState<string | null>(null);
  const [restLogWeight, setRestLogWeight] = useState<string>('');
  const [restLogReps, setRestLogReps] = useState<string>('');
  const [isSwapNextModalOpen, setIsSwapNextModalOpen] = useState(false);
  const [swapSearch, setSwapSearch] = useState('');
  const [showFullChecklistInFocus, setShowFullChecklistInFocus] = useState(false);
  const [isFinishModalOpen, setIsFinishModalOpen] = useState(false);
  const [isResumeConfirmOpen, setIsResumeConfirmOpen] = useState(false);
  const pendingPausedActionRef = useRef<(() => void) | null>(null);
  const setAccumulatedSecsRef = useRef(0);
  const setLastResumeTimeRef = useRef<number | null>(null);

  // Add Exercise Modal State
  const [isAddExerciseModalOpen, setIsAddExerciseModalOpen] = useState(false);
  const [availableExercises, setAvailableExercises] = useState<AvailableExercise[]>([]);
  const [exerciseSearch, setExerciseSearch] = useState('');
  const [filterMuscle, setFilterMuscle] = useState<string>('Todos');
  const [loadingAvailableExercises, setLoadingAvailableExercises] = useState(false);

  // Latest Logs Cache for smart auto-fill and PR detection
  const [latestLogsCache, setLatestLogsCache] = useState<
    Record<string, { cargaKg: number; reps: number; best1RM?: number }>
  >({});

  // Finish Workout Modal & Discard Confirmation
  const [isFinishing, setIsFinishing] = useState(false);
  const [isCelebrationOpen, setIsCelebrationOpen] = useState(false);
  const [completedWorkoutStats, setCompletedWorkoutStats] = useState<{
    durationSecs: number;
    activeSecs: number;
    restSecs: number;
    volumeKg: number;
    totalSets: number;
    exerciseCount: number;
  } | null>(null);
  const [isDiscardConfirmOpen, setIsDiscardConfirmOpen] = useState(false);

  // Save Workout Template Modal State
  const [isSaveTemplateModalOpen, setIsSaveTemplateModalOpen] = useState(false);
  const [templateNameInput, setTemplateNameInput] = useState('');
  const [selectedMuscleGroups, setSelectedMuscleGroups] = useState<string[]>([]);
  const [isSavingTemplate, setIsSavingTemplate] = useState(false);
  const [saveSuccessMessage, setSaveSuccessMessage] = useState<string | null>(null);

  // Load Workout Template Modal State
  const [isLoadTemplateModalOpen, setIsLoadTemplateModalOpen] = useState(false);
  const [savedTemplates, setSavedTemplates] = useState<SavedWorkoutTemplate[]>([]);
  const [isLoadingTemplates, setIsLoadingTemplates] = useState(false);
  const [deletingTemplateId, setDeletingTemplateId] = useState(null as string | null);

  // Modal State: Exercise Demonstration Guide (GIF + Descrição)
  const [exerciseGuideModal, setExerciseGuideModal] = useState<{
    nomeExercicio: string;
    muscleGroup: string;
    gifUrl?: string;
    thumbnailUrl?: string;
    description?: string;
  } | null>(null);

  const handleOpenExerciseGuide = (exercise: {
    id?: string;
    exerciseId?: string;
    nomeExercicio: string;
    muscleGroup?: string;
    gifUrl?: string;
    thumbnailUrl?: string;
    description?: string;
  }) => {
    const guide = getExerciseGuide({
      id: exercise.exerciseId || exercise.id,
      name: exercise.nomeExercicio
    });
    setExerciseGuideModal({
      nomeExercicio: exercise.nomeExercicio,
      muscleGroup: exercise.muscleGroup || guide.muscleGroup || '',
      gifUrl: guide.gifUrl || exercise.gifUrl,
      thumbnailUrl: guide.thumbnailUrl || exercise.thumbnailUrl,
      description: exercise.description || guide.description
    });
  };

  // Timer Interval Reference
  const timerIntervalRef = useRef<NodeJS.Timeout | null>(null);

  // Storage key
  const storageKey = user ? `clipzbody_active_workout_${user.uid}` : null;

  // Helper: calculate 1RM using Brzycki formula
  const calculate1RM = (cargaKg: number, repsCount: number) => {
    if (repsCount <= 0) return 0;
    if (repsCount === 1) return cargaKg;
    return cargaKg * (1 + repsCount / 30);
  };

  // 1. Authentication guard & Load/Restore from localStorage or URL params
  useEffect(() => {
    if (!authLoading) {
      if (!user) {
        router.replace('/login');
        return;
      }

      // Check if there is an existing workout in localStorage
      if (storageKey) {
        try {
          const saved = localStorage.getItem(storageKey);
          if (saved) {
            const parsed = JSON.parse(saved);
            if (parsed && (parsed.isCompleted || parsed.isFinished)) {
              localStorage.removeItem(storageKey);
            } else if (parsed && Array.isArray(parsed.exercises) && parsed.exercises.length > 0) {
              const now = Date.now();
              const lastSaved = parsed.lastSavedAt || parsed.lastResumeTime || now;
              const diffFromSave = Math.floor((now - lastSaved) / 1000);

              // Auto-discard abandoned workouts older than 18 hours
              if (diffFromSave >= 64800) {
                localStorage.removeItem(storageKey);
              } else {
                setWorkoutTitle(parsed.title || 'Treino de Hoje');
                setExercises(parsed.exercises);

                const firstIncomplete = parsed.exercises.find((ex: ActiveExercise) =>
                  ex.sets.some((s) => !s.completed)
                );
                const restoredActiveExId =
                  parsed.activeExerciseId &&
                  parsed.exercises.some((e: ActiveExercise) => e.id === parsed.activeExerciseId)
                    ? parsed.activeExerciseId
                    : firstIncomplete
                    ? firstIncomplete.id
                    : parsed.exercises[0]?.id || null;
                setActiveExerciseId(restoredActiveExId);

                if (typeof parsed.restDuration === 'number' && parsed.restDuration > 0) {
                  setRestDuration(parsed.restDuration);
                }

                const isStarted = !!parsed.isWorkoutStarted;
                setIsWorkoutStarted(isStarted);
                isWorkoutStartedRef.current = isStarted;

                const isPaused = !!parsed.isTimerPaused;
                setIsTimerPaused(isPaused);
                isTimerPausedRef.current = isPaused;

                const acc =
                  typeof parsed.accumulatedSeconds === 'number'
                    ? parsed.accumulatedSeconds
                    : parsed.elapsedSeconds || 0;
                accumulatedSecondsRef.current = acc;

                if (isStarted && !isPaused && parsed.lastResumeTime) {
                  lastResumeTimeRef.current = parsed.lastResumeTime;
                  const currentSecs =
                    acc + Math.max(0, Math.floor((now - parsed.lastResumeTime) / 1000));
                  setElapsedSeconds(currentSecs);
                } else {
                  lastResumeTimeRef.current = null;
                  setElapsedSeconds(acc);
                }

                // Restore Focus Mode phase, per-set timer, active/rest totals, and rest countdown
                const restoredPhase: 'executing' | 'resting' | 'exercise_done' =
                  parsed.focusPhase === 'resting' || parsed.focusPhase === 'exercise_done'
                    ? parsed.focusPhase
                    : 'executing';
                setFocusPhase(restoredPhase);

                const elapsedSinceSave = Math.max(0, diffFromSave);
                const savedSetSecs =
                  typeof parsed.currentSetSeconds === 'number' ? parsed.currentSetSeconds : 0;
                const savedActiveSecs =
                  typeof parsed.activeSecondsTotal === 'number' ? parsed.activeSecondsTotal : 0;
                const savedRestSecs =
                  typeof parsed.restSecondsTotal === 'number' ? parsed.restSecondsTotal : 0;

                if (isStarted && !isPaused && restoredPhase === 'executing') {
                  const restoredSetSecs = savedSetSecs + elapsedSinceSave;
                  setAccumulatedSecsRef.current = restoredSetSecs;
                  setLastResumeTimeRef.current = now;
                  setCurrentSetSeconds(restoredSetSecs);
                  setActiveSecondsTotal(savedActiveSecs + elapsedSinceSave);
                  setRestSecondsTotal(savedRestSecs);
                } else if (isStarted && !isPaused && restoredPhase === 'resting') {
                  setAccumulatedSecsRef.current = savedSetSecs;
                  setLastResumeTimeRef.current = null;
                  setCurrentSetSeconds(savedSetSecs);
                  setActiveSecondsTotal(savedActiveSecs);
                  setRestSecondsTotal(savedRestSecs + elapsedSinceSave);
                } else {
                  setAccumulatedSecsRef.current = savedSetSecs;
                  setLastResumeTimeRef.current = null;
                  setCurrentSetSeconds(savedSetSecs);
                  setActiveSecondsTotal(savedActiveSecs);
                  setRestSecondsTotal(savedRestSecs);
                }

                if (parsed.restingSetId) setRestingSetId(parsed.restingSetId);
                if (typeof parsed.restLogWeight === 'string') setRestLogWeight(parsed.restLogWeight);
                if (typeof parsed.restLogReps === 'string') setRestLogReps(parsed.restLogReps);

                if (parsed.isRestActive && typeof parsed.restEndTime === 'number') {
                  const remaining = Math.max(0, Math.ceil((parsed.restEndTime - now) / 1000));
                  setRestRemainingSecs(remaining);
                  if (remaining > 0) {
                    restEndTimeRef.current = parsed.restEndTime;
                    setIsRestActive(true);
                  } else {
                    restEndTimeRef.current = null;
                    setIsRestActive(false);
                  }
                } else if (restoredPhase === 'resting') {
                  setRestRemainingSecs(0);
                  setIsRestActive(false);
                }

                setIsInitialized(true);
                return;
              }
            }
          }
        } catch (e) {
          console.error('Error loading workout from localStorage:', e);
        }
      }

      // If no saved workout, check URL params for initial preset or templateId
      const templateIdParam = searchParams.get('templateId');
      const presetGroup = searchParams.get('preset');
      const initialTitle = presetGroup ? `Treino: ${presetGroup}` : 'Treino do Dia';
      setWorkoutTitle(initialTitle);
      setElapsedSeconds(0);
      accumulatedSecondsRef.current = 0;
      lastResumeTimeRef.current = null;
      setIsTimerPaused(false);
      isTimerPausedRef.current = false;
      setIsWorkoutStarted(false);
      isWorkoutStartedRef.current = false;
      setExercises([]);
      setIsInitialized(true);

      if (templateIdParam && user) {
        fetchAndEnsureSavedWorkouts(user.uid)
          .then((templates) => {
            const matched = templates.find(
              (t) => t.id === templateIdParam || t.defaultKey === templateIdParam
            );
            if (matched) {
              setWorkoutTitle(matched.title);
              const reconstructed: ActiveExercise[] = matched.exercises.map((savedEx, idx) => {
                const guide = getExerciseGuide({
                  id: savedEx.exerciseId,
                  name: savedEx.nomeExercicio
                });
                const setsData =
                  Array.isArray(savedEx.sets) && savedEx.sets.length > 0
                    ? savedEx.sets
                    : [
                        { setNumber: 1, cargaKg: '', reps: 10 },
                        { setNumber: 2, cargaKg: '', reps: 10 },
                        { setNumber: 3, cargaKg: '', reps: 10 }
                      ];
                return {
                  id: `ex_${Date.now()}_${idx}_${Math.random().toString(36).substring(2, 6)}`,
                  exerciseId: savedEx.exerciseId,
                  nomeExercicio: guide.nome || savedEx.nomeExercicio,
                  muscleGroup: savedEx.muscleGroup || guide.muscleGroup || '',
                  thumbnailUrl: guide.thumbnailUrl || savedEx.thumbnailUrl,
                  gifUrl: guide.gifUrl || savedEx.gifUrl,
                  description: savedEx.description || guide.description,
                  sets: setsData.map((s, sIdx) => ({
                    id: `set_${idx}_${sIdx}_${Date.now()}_${Math.random().toString(36).substring(2, 5)}`,
                    setNumber: s.setNumber || sIdx + 1,
                    cargaKg: typeof s.cargaKg === 'number' ? s.cargaKg : '',
                    reps: typeof s.reps === 'number' ? s.reps : '',
                    completed: false
                  }))
                };
              });
              setExercises(reconstructed);
              if (reconstructed.length > 0) {
                setActiveExerciseId(reconstructed[0].id);
              }
            }
          })
          .catch((e) => console.error('Error auto-loading template from URL:', e));
      }
    }
  }, [user, authLoading, storageKey, router, searchParams]);

  // 2. Fetch available exercises and user's past logs for auto-complete
  useEffect(() => {
    if (!user) return;

    const fetchExercisesAndLogs = async () => {
      setLoadingAvailableExercises(true);
      try {
        // Preview mode fallback
        if (user.uid === 'preview_user_uid') {
          const predefinedList: AvailableExercise[] = PREDEFINED_EXERCISES.map((pe) => ({
            id: pe.id,
            nomeExercicio: pe.nome,
            muscleGroup: pe.muscleGroup,
            thumbnailUrl: pe.thumbnailUrl,
            gifUrl: pe.gifUrl,
            description: pe.description
          }));
          setAvailableExercises(predefinedList);
          const previewCache: Record<string, { cargaKg: number; reps: number; best1RM?: number }> = {
            pre_supino_reto_barra: { cargaKg: 84, reps: 8, best1RM: 102.5 },
            pre_supino_inclinado_halteres: { cargaKg: 32, reps: 10, best1RM: 42.6 },
            pre_peck_deck: { cargaKg: 65, reps: 12, best1RM: 91.0 },
            pre_overhead_press: { cargaKg: 50, reps: 8, best1RM: 63.3 },
            pre_lateral_raise: { cargaKg: 14, reps: 12, best1RM: 19.6 },
            pre_triceps_pulley_corda: { cargaKg: 35, reps: 10, best1RM: 46.6 },
            pre_triceps_testa_barra_w: { cargaKg: 30, reps: 10, best1RM: 40.0 }
          };
          setLatestLogsCache(previewCache);
          setExercises((prev) =>
            prev.map((ex) => {
              const past = previewCache[ex.exerciseId];
              if (!past) return ex;
              const prevRef = `${past.cargaKg}kg × ${past.reps}`;
              return {
                ...ex,
                sets: ex.sets.map((s) => ({
                  ...s,
                  previousRef: s.previousRef || prevRef,
                  cargaKg: s.cargaKg === '' ? past.cargaKg : s.cargaKg,
                  reps: s.reps === '' ? past.reps : s.reps
                }))
              };
            })
          );
          setLoadingAvailableExercises(false);
          return;
        }

        // Fetch custom exercises
        const exQuery = query(collection(db, 'exercises'), where('userId', '==', user.uid));
        const exSnap = await getDocs(exQuery);
        const customList: AvailableExercise[] = [];
        const docToPredefinedId: Record<string, string> = {};

        const hasAlternadoDoc = exSnap.docs.some(
          (d) => normalizeExerciseName(d.data().nomeExercicio || '') === 'alternado'
        );

        exSnap.forEach((docSnap) => {
          const d = docSnap.data();
          const rawNorm = normalizeExerciseName(d.nomeExercicio || '');
          if (hasAlternadoDoc && rawNorm === 'rosca alternada') {
            deleteDoc(docSnap.ref).catch(console.error);
            return;
          }

          const migration = resolveExerciseMigration({
            nomeExercicio: d.nomeExercicio,
            predefinedId: d.predefinedId,
            migratedV2: d.migratedV2
          });

          if (migration.shouldDelete) {
            deleteDoc(docSnap.ref).catch(console.error);
            return;
          }

          let currentName = d.nomeExercicio;
          let currentPredefinedId = d.predefinedId;

          if (migration.newName || migration.newPredefinedId) {
            currentName = migration.newName || currentName;
            currentPredefinedId = migration.newPredefinedId || currentPredefinedId;
            const updatePayload: Record<string, any> = {
              nomeExercicio: currentName
            };
            if (currentPredefinedId) updatePayload.predefinedId = currentPredefinedId;
            if (migration.markMigratedV2) updatePayload.migratedV2 = true;
            updateDoc(docSnap.ref, updatePayload).catch(console.error);
          }

          const guide = getExerciseGuide({
            id: currentPredefinedId || docSnap.id,
            name: currentName
          });
          if (currentPredefinedId) {
            docToPredefinedId[docSnap.id] = currentPredefinedId;
          }
          customList.push({
            id: docSnap.id,
            nomeExercicio: currentName,
            muscleGroup: d.muscleGroup,
            thumbnailUrl: guide.thumbnailUrl || d.thumbnailUrl,
            gifUrl: guide.gifUrl || d.gifUrl,
            description: guide.description || d.description
          });
        });

        // Predefined exercises
        const predefinedList: AvailableExercise[] = PREDEFINED_EXERCISES.map((pe) => ({
          id: pe.id,
          nomeExercicio: pe.nome,
          muscleGroup: pe.muscleGroup,
          thumbnailUrl: pe.thumbnailUrl,
          gifUrl: pe.gifUrl,
          description: pe.description
        }));

        // Combine and deduplicate
        const combined = [...customList, ...predefinedList];
        const unique = combined.filter(
          (v, i, a) =>
            a.findIndex(
              (t) => normalizeExerciseName(t.nomeExercicio) === normalizeExerciseName(v.nomeExercicio)
            ) === i
        );
        unique.sort((a, b) => a.nomeExercicio.localeCompare(b.nomeExercicio));
        setAvailableExercises(unique);

        // Fetch recent strength logs to have past reference loads
        const logsQuery = query(collection(db, 'strength_logs'), where('userId', '==', user.uid));
        const logsSnap = await getDocs(logsQuery);
        const latestMap: Record<
          string,
          { cargaKg: number; reps: number; timestamp: number; best1RM: number }
        > = {};

        logsSnap.forEach((d) => {
          const data = d.data();
          const t = data.data?.seconds ? data.data.seconds * 1000 : new Date(data.data).getTime();
          const exId = data.exerciseId;
          const oneRm = data.oneRmCalculado || calculate1RM(data.cargaKg || 0, data.reps || 0);
          if (!latestMap[exId] || t > latestMap[exId].timestamp) {
            latestMap[exId] = {
              cargaKg: data.cargaKg,
              reps: data.reps,
              timestamp: t,
              best1RM: Math.max(oneRm, latestMap[exId]?.best1RM || 0)
            };
          } else if (oneRm > latestMap[exId].best1RM) {
            latestMap[exId].best1RM = oneRm;
          }

          const mappedPredefined = docToPredefinedId[exId];
          if (mappedPredefined) {
            if (!latestMap[mappedPredefined] || t > latestMap[mappedPredefined].timestamp) {
              latestMap[mappedPredefined] = {
                cargaKg: data.cargaKg,
                reps: data.reps,
                timestamp: t,
                best1RM: Math.max(oneRm, latestMap[mappedPredefined]?.best1RM || 0)
              };
            } else if (oneRm > latestMap[mappedPredefined].best1RM) {
              latestMap[mappedPredefined].best1RM = oneRm;
            }
          }
        });

        const cleanMap: Record<string, { cargaKg: number; reps: number; best1RM?: number }> = {};
        Object.entries(latestMap).forEach(([k, v]) => {
          cleanMap[k] = { cargaKg: v.cargaKg, reps: v.reps, best1RM: v.best1RM };
        });
        setLatestLogsCache(cleanMap);

        // Enrich any pre-loaded template exercises with previousRef & past load if empty
        setExercises((prev) =>
          prev.map((ex) => {
            const past = cleanMap[ex.exerciseId];
            if (!past) return ex;
            const prevRef = `${past.cargaKg}kg × ${past.reps}`;
            return {
              ...ex,
              sets: ex.sets.map((s) => ({
                ...s,
                previousRef: s.previousRef || prevRef,
                cargaKg: s.cargaKg === '' ? past.cargaKg : s.cargaKg
              }))
            };
          })
        );
      } catch (err) {
        console.error('Error loading exercises/logs:', err);
      } finally {
        setLoadingAvailableExercises(false);
      }
    };

    fetchExercisesAndLogs();
  }, [user]);

  // 3. Workout Duration Timer (Wall-clock accurate with background resilience)
  useEffect(() => {
    if (
      !isInitialized ||
      !isWorkoutStarted ||
      isTimerPaused ||
      isWorkoutCompleted ||
      isFinishedRef.current
    ) {
      if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
      return;
    }

    if (!lastResumeTimeRef.current) {
      lastResumeTimeRef.current = Date.now();
    }

    const updateTimer = () => {
      if (isFinishedRef.current || !isWorkoutStartedRef.current || isTimerPausedRef.current) return;
      const now = Date.now();
      const resume = lastResumeTimeRef.current || now;
      const currentSecs =
        accumulatedSecondsRef.current + Math.max(0, Math.floor((now - resume) / 1000));
      setElapsedSeconds(currentSecs);
    };

    updateTimer();
    timerIntervalRef.current = setInterval(updateTimer, 1000);

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible' || document.hasFocus()) {
        updateTimer();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);

    return () => {
      if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
    };
  }, [isInitialized, isWorkoutStarted, isTimerPaused, isWorkoutCompleted]);

  // 3b. Inline Rest Timer Countdown (respects workout pause)
  useEffect(() => {
    if (!isRestActive || isTimerPaused) return;

    if (!restEndTimeRef.current) {
      restEndTimeRef.current = Date.now() + restRemainingSecs * 1000;
    }

    const tick = () => {
      if (!restEndTimeRef.current || isTimerPausedRef.current) return;
      const diff = Math.max(0, Math.ceil((restEndTimeRef.current - Date.now()) / 1000));
      setRestRemainingSecs(diff);
      if (diff <= 0) {
        restEndTimeRef.current = null;
        setIsRestActive(false);
      }
    };

    tick();
    const interval = setInterval(tick, 250);
    return () => clearInterval(interval);
  }, [isRestActive, isTimerPaused]);

  // 3c. Per-set Timer (wall-clock safe across pause/resume) + Active vs Rest Time Tracker
  useEffect(() => {
    if (!isWorkoutStarted || isTimerPaused || isWorkoutCompleted) return;

    if (focusPhase === 'executing' && !setLastResumeTimeRef.current) {
      setLastResumeTimeRef.current = Date.now();
    }

    const interval = setInterval(() => {
      if (focusPhase === 'executing') {
        if (setLastResumeTimeRef.current) {
          const liveSetSecs =
            setAccumulatedSecsRef.current +
            Math.max(0, Math.floor((Date.now() - setLastResumeTimeRef.current) / 1000));
          setCurrentSetSeconds(liveSetSecs);
        } else {
          setCurrentSetSeconds((prev) => prev + 1);
        }
        setActiveSecondsTotal((prev) => prev + 1);
      } else if (focusPhase === 'resting') {
        setRestSecondsTotal((prev) => prev + 1);
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [isWorkoutStarted, isTimerPaused, isWorkoutCompleted, focusPhase]);

  const startInlineRestTimer = (durationSecs = restDuration) => {
    restEndTimeRef.current = Date.now() + durationSecs * 1000;
    setRestRemainingSecs(durationSecs);
    setIsRestActive(true);
  };

  const handleAddRestSeconds = (extraSecs: number) => {
    if (restEndTimeRef.current) {
      restEndTimeRef.current += extraSecs * 1000;
    } else {
      restEndTimeRef.current = Date.now() + (restRemainingSecs + extraSecs) * 1000;
    }
    setRestRemainingSecs((prev) => prev + extraSecs);
  };

  const handleSkipRestTimer = () => {
    restEndTimeRef.current = null;
    setIsRestActive(false);
  };

  // 4. Save to localStorage continuously
  useEffect(() => {
    if (!isInitialized || !storageKey) return;
    if (isFinishedRef.current || isWorkoutCompleted) return;

    if (exercises.length === 0 && !isWorkoutStarted) {
      try {
        localStorage.removeItem(storageKey);
      } catch (e) {
        console.error('Error clearing empty workout from localStorage:', e);
      }
      return;
    }

    try {
      const payload = {
        title: workoutTitle,
        elapsedSeconds,
        accumulatedSeconds: accumulatedSecondsRef.current,
        lastResumeTime: lastResumeTimeRef.current,
        isTimerPaused,
        isWorkoutStarted,
        restDuration,
        activeExerciseId,
        focusPhase,
        currentSetSeconds,
        activeSecondsTotal,
        restSecondsTotal,
        restingSetId,
        restLogWeight,
        restLogReps,
        isRestActive,
        restEndTime: restEndTimeRef.current,
        isCompleted: false,
        lastSavedAt: Date.now(),
        exercises
      };
      localStorage.setItem(storageKey, JSON.stringify(payload));
    } catch (e) {
      console.error('Error saving workout to localStorage:', e);
    }
  }, [
    isInitialized,
    storageKey,
    workoutTitle,
    elapsedSeconds,
    isTimerPaused,
    isWorkoutStarted,
    restDuration,
    activeExerciseId,
    focusPhase,
    currentSetSeconds,
    activeSecondsTotal,
    restSecondsTotal,
    restingSetId,
    restLogWeight,
    restLogReps,
    isRestActive,
    exercises,
    isWorkoutCompleted
  ]);

  // 4b. Prevent accidental Pull-to-Refresh gesture & warn on unload while workout is active
  useEffect(() => {
    if (!isWorkoutStarted || isWorkoutCompleted) return;

    let touchStartY = 0;

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 1) {
        touchStartY = e.touches[0].clientY;
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const currentY = e.touches[0].clientY;
      const isPullingDown = currentY - touchStartY > 0;
      if (isPullingDown && window.scrollY <= 0) {
        // Allow scrolling inside inner overflow containers (modals/lists)
        let el = e.target as HTMLElement | null;
        while (el && el !== document.body) {
          const style = window.getComputedStyle(el);
          if (
            (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
            el.scrollTop > 0
          ) {
            return;
          }
          el = el.parentElement;
        }
        e.preventDefault();
      }
    };

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!isFinishedRef.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };

    document.addEventListener('touchstart', handleTouchStart, { passive: true });
    document.addEventListener('touchmove', handleTouchMove, { passive: false });
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      document.removeEventListener('touchstart', handleTouchStart);
      document.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [isWorkoutStarted, isWorkoutCompleted]);

  // Helper: format duration hh:mm:ss or mm:ss
  const formatTimerHud = (totalSecs: number) => {
    const h = Math.floor(totalSecs / 3600);
    const m = Math.floor((totalSecs % 3600) / 60);
    const s = totalSecs % 60;
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s
      .toString()
      .padStart(2, '0')}`;
  };

  const formatRestTime = (totalSecs: number) => {
    const m = Math.floor(totalSecs / 60);
    const s = totalSecs % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  // --- EXERCISE ACTIONS ---
  const handleAddExerciseToWorkout = (exercise: AvailableExercise) => {
    const past = latestLogsCache[exercise.id];
    const prevRef = past ? `${past.cargaKg}kg × ${past.reps}` : undefined;
    const guide = getExerciseGuide({ id: exercise.id, name: exercise.nomeExercicio });

    const newExercise: ActiveExercise = {
      id: `ex_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      exerciseId: exercise.id,
      nomeExercicio: exercise.nomeExercicio,
      muscleGroup: exercise.muscleGroup,
      thumbnailUrl: exercise.thumbnailUrl || guide.thumbnailUrl,
      gifUrl: exercise.gifUrl || guide.gifUrl,
      description: exercise.description || guide.description,
      sets: [
        {
          id: `set_1_${Date.now()}`,
          setNumber: 1,
          cargaKg: past ? past.cargaKg : '',
          reps: past ? past.reps : 10,
          completed: false,
          previousRef: prevRef
        },
        {
          id: `set_2_${Date.now()}`,
          setNumber: 2,
          cargaKg: past ? past.cargaKg : '',
          reps: past ? past.reps : 10,
          completed: false,
          previousRef: prevRef
        },
        {
          id: `set_3_${Date.now()}`,
          setNumber: 3,
          cargaKg: past ? past.cargaKg : '',
          reps: past ? past.reps : 10,
          completed: false,
          previousRef: prevRef
        }
      ]
    };

    setExercises((prev) => [...prev, newExercise]);
    setActiveExerciseId(newExercise.id);
    setIsAddExerciseModalOpen(false);
  };

  const handleRemoveExercise = (exerciseInstanceId: string) => {
    setExercises((prev) => {
      const remaining = prev.filter((ex) => ex.id !== exerciseInstanceId);
      if (activeExerciseId === exerciseInstanceId) {
        const nextIncomplete = remaining.find((ex) => ex.sets.some((s) => !s.completed));
        setActiveExerciseId(nextIncomplete ? nextIncomplete.id : remaining[0]?.id || null);
      }
      return remaining;
    });
  };

  // --- SET ACTIONS ---
  const handleAddSet = (exerciseInstanceId: string) => {
    setExercises((prev) =>
      prev.map((ex) => {
        if (ex.id !== exerciseInstanceId) return ex;
        const lastSet = ex.sets[ex.sets.length - 1];
        const newSetNumber = ex.sets.length + 1;
        const newSet: WorkoutSet = {
          id: `set_${newSetNumber}_${Date.now()}`,
          setNumber: newSetNumber,
          cargaKg: lastSet ? lastSet.cargaKg : '',
          reps: lastSet ? lastSet.reps : 10,
          completed: false,
          previousRef: lastSet?.previousRef
        };
        return { ...ex, sets: [...ex.sets, newSet] };
      })
    );
  };

  const handleRemoveSet = (exerciseInstanceId: string, setId: string) => {
    setExercises((prev) =>
      prev.map((ex) => {
        if (ex.id !== exerciseInstanceId) return ex;
        const filtered = ex.sets.filter((s) => s.id !== setId);
        const renumbered = filtered.map((s, idx) => ({ ...s, setNumber: idx + 1 }));
        return { ...ex, sets: renumbered };
      })
    );
  };

  const handleUpdateSet = (
    exerciseInstanceId: string,
    setId: string,
    field: 'cargaKg' | 'reps',
    value: string
  ) => {
    const num = value === '' ? '' : Math.max(0, parseFloat(value) || 0);
    setExercises((prev) =>
      prev.map((ex) => {
        if (ex.id !== exerciseInstanceId) return ex;
        return {
          ...ex,
          sets: ex.sets.map((s) => (s.id === setId ? { ...s, [field]: num } : s))
        };
      })
    );
  };

  const handleToggleSetComplete = (exerciseInstanceId: string, setId: string) => {
    // Auto-start workout timer if user checks a set while workout hasn't started yet
    if (!isWorkoutStartedRef.current) {
      const now = Date.now();
      accumulatedSecondsRef.current = 0;
      lastResumeTimeRef.current = now;
      isWorkoutStartedRef.current = true;
      isTimerPausedRef.current = false;
      setIsWorkoutStarted(true);
      setIsTimerPaused(false);
    }

    let justCompleted = false;
    let nextActiveExerciseIdToSet: string | null | undefined = undefined;

    setExercises((prev) => {
      const updated = prev.map((ex) => {
        if (ex.id !== exerciseInstanceId) return ex;
        const newSets = ex.sets.map((s) => {
          if (s.id === setId) {
            const nextVal = !s.completed;
            if (nextVal) justCompleted = true;
            return { ...s, completed: nextVal };
          }
          return s;
        });
        return { ...ex, sets: newSets };
      });

      // Check if the current exercise just had its final set completed:
      // If so, auto-minimize it and expand the next incomplete exercise!
      const targetEx = updated.find((ex) => ex.id === exerciseInstanceId);
      if (targetEx && justCompleted && targetEx.sets.every((s) => s.completed)) {
        const currentIndex = updated.findIndex((ex) => ex.id === exerciseInstanceId);
        const nextIncompleteAfter = updated
          .slice(currentIndex + 1)
          .find((ex) => ex.sets.some((s) => !s.completed));
        const anyIncomplete = updated.find((ex) => ex.sets.some((s) => !s.completed));
        nextActiveExerciseIdToSet = nextIncompleteAfter
          ? nextIncompleteAfter.id
          : anyIncomplete
          ? anyIncomplete.id
          : null;
      }

      return updated;
    });

    if (nextActiveExerciseIdToSet !== undefined) {
      setActiveExerciseId(nextActiveExerciseIdToSet);
    }

    if (justCompleted) {
      startInlineRestTimer(restDuration);
    }
  };

  // --- WORKOUT TOTAL STATS ---
  let totalSetsCount = 0;
  let completedSetsCount = 0;
  let totalVolumeKg = 0;
  let completedExercisesCount = 0;

  exercises.forEach((ex) => {
    const allDone = ex.sets.length > 0 && ex.sets.every((s) => s.completed);
    if (allDone) completedExercisesCount++;
    ex.sets.forEach((s) => {
      totalSetsCount++;
      if (s.completed) {
        completedSetsCount++;
        const c = typeof s.cargaKg === 'number' ? s.cargaKg : 0;
        const r = typeof s.reps === 'number' ? s.reps : 0;
        totalVolumeKg += c * r;
      }
    });
  });

  const progressPercent =
    totalSetsCount > 0 ? Math.round((completedSetsCount / totalSetsCount) * 100) : 0;

  // --- TIMER ACTIONS ---
  const handleStartWorkout = () => {
    if (exercises.length === 0) {
      setIsAddExerciseModalOpen(true);
      return;
    }
    const now = Date.now();
    accumulatedSecondsRef.current = 0;
    lastResumeTimeRef.current = now;
    isWorkoutStartedRef.current = true;
    isTimerPausedRef.current = false;
    setIsWorkoutStarted(true);
    setIsTimerPaused(false);
    setElapsedSeconds(0);
    setAccumulatedSecsRef.current = 0;
    setLastResumeTimeRef.current = now;
    setCurrentSetSeconds(0);
    setActiveSecondsTotal(0);
    setRestSecondsTotal(0);
    setFocusPhase('executing');
    setRestingSetId(null);

    const firstIncomplete = exercises.find((ex) => ex.sets.some((s) => !s.completed));
    if (firstIncomplete) {
      setActiveExerciseId(firstIncomplete.id);
    } else if (exercises[0]) {
      setActiveExerciseId(exercises[0].id);
      setFocusPhase('exercise_done');
    }
  };

  // --- REORDER EXERCISES IN PREPARATION MODE ---
  const handleMoveExercise = (index: number, direction: 'up' | 'down') => {
    const targetIdx = direction === 'up' ? index - 1 : index + 1;
    if (targetIdx < 0 || targetIdx >= exercises.length) return;
    setExercises((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(targetIdx, 0, moved);
      return next;
    });
  };

  // --- INTERACTIVE FOCUS MODE HELPERS & HANDLERS ---
  const focusedExercise =
    exercises.find((e) => e.id === activeExerciseId) ||
    exercises.find((e) => e.sets.some((s) => !s.completed)) ||
    exercises[0] ||
    null;

  const focusedExerciseIndex = focusedExercise
    ? exercises.findIndex((e) => e.id === focusedExercise.id)
    : -1;

  const nextQueuedExercise = (() => {
    if (!focusedExercise) return null;
    // First look after the current exercise for an incomplete one
    for (let i = focusedExerciseIndex + 1; i < exercises.length; i++) {
      if (exercises[i].sets.some((s) => !s.completed)) return exercises[i];
    }
    // Otherwise wrap around to any earlier incomplete exercise
    for (let i = 0; i < focusedExerciseIndex; i++) {
      if (exercises[i].sets.some((s) => !s.completed)) return exercises[i];
    }
    return null;
  })();

  const resetSetTimerForNewSet = () => {
    setAccumulatedSecsRef.current = 0;
    setLastResumeTimeRef.current = isTimerPausedRef.current ? null : Date.now();
    setCurrentSetSeconds(0);
  };

  const runOrPromptResume = (action: () => void) => {
    if (isWorkoutStartedRef.current && isTimerPausedRef.current) {
      pendingPausedActionRef.current = action;
      setIsResumeConfirmOpen(true);
      return;
    }
    action();
  };

  const handleFocusStartRest = () => {
    runOrPromptResume(() => {
      if (!focusedExercise) return;
      const targetSet = focusedExercise.sets.find((s) => !s.completed);
      if (!targetSet) {
        setFocusPhase('exercise_done');
        return;
      }

      // Freeze per-set timer while resting
      if (setLastResumeTimeRef.current) {
        setAccumulatedSecsRef.current += Math.max(
          0,
          Math.floor((Date.now() - setLastResumeTimeRef.current) / 1000)
        );
        setLastResumeTimeRef.current = null;
      }

      // Smart pre-fill from current set, last completed set in this exercise, or historical cache
      const completedInEx = focusedExercise.sets.filter((s) => s.completed);
      const lastCompleted = completedInEx[completedInEx.length - 1];
      const past = latestLogsCache[focusedExercise.exerciseId];

      const initialWeight =
        targetSet.cargaKg !== '' && targetSet.cargaKg !== undefined
          ? String(targetSet.cargaKg)
          : lastCompleted && lastCompleted.cargaKg !== ''
          ? String(lastCompleted.cargaKg)
          : past?.cargaKg
          ? String(past.cargaKg)
          : '';

      const initialReps =
        targetSet.reps !== '' && targetSet.reps !== undefined
          ? String(targetSet.reps)
          : lastCompleted && lastCompleted.reps !== ''
          ? String(lastCompleted.reps)
          : past?.reps
          ? String(past.reps)
          : '';

      setRestingSetId(targetSet.id);
      setRestLogWeight(initialWeight);
      setRestLogReps(initialReps);
      setFocusPhase('resting');
      startInlineRestTimer(restDuration);
    });
  };

  const handleFocusContinue = () => {
    runOrPromptResume(() => {
      if (!focusedExercise) return;

      const targetSetId =
        focusPhase === 'resting' && restingSetId
          ? restingSetId
          : focusedExercise.sets.find((s) => !s.completed)?.id;

      if (!targetSetId) {
        handleSkipRestTimer();
        setRestingSetId(null);
        setFocusPhase('exercise_done');
        return;
      }

      const parsedWeight =
        restLogWeight.trim() === '' ? '' : Number(restLogWeight.replace(',', '.'));
      const parsedReps = restLogReps.trim() === '' ? '' : parseInt(restLogReps, 10);

      // Compute remaining incomplete sets synchronously BEFORE setExercises
      const remainingIncompleteAfter = focusedExercise.sets.filter(
        (s) => !s.completed && s.id !== targetSetId
      ).length;

      setExercises((prev) =>
        prev.map((ex) => {
          if (ex.id !== focusedExercise.id) return ex;
          const updatedSets = ex.sets.map((s) => {
            if (s.id !== targetSetId) return s;
            if (focusPhase === 'resting') {
              return {
                ...s,
                cargaKg:
                  typeof parsedWeight === 'number' && !isNaN(parsedWeight)
                    ? parsedWeight
                    : s.cargaKg,
                reps:
                  typeof parsedReps === 'number' && !isNaN(parsedReps) ? parsedReps : s.reps,
                completed: true
              };
            }
            return { ...s, completed: true };
          });
          return { ...ex, sets: updatedSets };
        })
      );

      handleSkipRestTimer();
      setRestingSetId(null);
      resetSetTimerForNewSet();

      if (remainingIncompleteAfter === 0) {
        setFocusPhase('exercise_done');
      } else {
        setFocusPhase('executing');
      }
    });
  };

  const handleFocusExtraSet = () => {
    runOrPromptResume(() => {
      if (!focusedExercise) return;
      const lastSet = focusedExercise.sets[focusedExercise.sets.length - 1];
      const past = latestLogsCache[focusedExercise.exerciseId];
      const newSet: WorkoutSet = {
        id: `set_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        setNumber: focusedExercise.sets.length + 1,
        cargaKg: lastSet?.cargaKg ?? past?.cargaKg ?? '',
        reps: lastSet?.reps ?? past?.reps ?? '',
        completed: false,
        previousRef: lastSet?.previousRef || (past ? `${past.cargaKg}kg × ${past.reps}` : undefined)
      };

      setExercises((prev) =>
        prev.map((ex) =>
          ex.id === focusedExercise.id ? { ...ex, sets: [...ex.sets, newSet] } : ex
        )
      );
      setRestingSetId(null);
      resetSetTimerForNewSet();
      setFocusPhase('executing');
    });
  };

  const handleFocusNextExercise = () => {
    runOrPromptResume(() => {
      handleSkipRestTimer();
      setRestingSetId(null);
      resetSetTimerForNewSet();
      if (nextQueuedExercise) {
        setActiveExerciseId(nextQueuedExercise.id);
        setFocusPhase('executing');
      } else {
        setIsFinishModalOpen(true);
      }
    });
  };

  const handleSelectNextFromWorkout = (targetExId: string) => {
    if (!focusedExercise) return;
    setExercises((prev) => {
      const currentIdx = prev.findIndex((e) => e.id === focusedExercise.id);
      const targetIdx = prev.findIndex((e) => e.id === targetExId);
      if (currentIdx === -1 || targetIdx === -1) return prev;
      const next = [...prev];
      const [moved] = next.splice(targetIdx, 1);
      const insertAt = targetIdx < currentIdx ? currentIdx : currentIdx + 1;
      next.splice(insertAt, 0, moved);
      return next;
    });
    setIsSwapNextModalOpen(false);
    setSwapSearch('');
  };

  const handleSelectNextFromCatalog = (catalogEx: AvailableExercise) => {
    if (!focusedExercise) return;
    const guide = getExerciseGuide({ id: catalogEx.id, name: catalogEx.nomeExercicio });
    const past = latestLogsCache[catalogEx.id];
    const newInstance: ActiveExercise = {
      id: `ex_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      exerciseId: catalogEx.id,
      nomeExercicio: catalogEx.nomeExercicio,
      muscleGroup: catalogEx.muscleGroup || guide.muscleGroup || 'Geral',
      thumbnailUrl: catalogEx.thumbnailUrl || guide.thumbnailUrl || '',
      gifUrl: catalogEx.gifUrl || guide.gifUrl || '',
      description: catalogEx.description || guide.description || '',
      sets: Array.from({ length: 3 }, (_, idx) => ({
        id: `set_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
        setNumber: idx + 1,
        cargaKg: past ? past.cargaKg : '',
        reps: past ? past.reps : '',
        completed: false,
        previousRef: past ? `${past.cargaKg}kg × ${past.reps}` : undefined
      }))
    };

    setExercises((prev) => {
      const currentIdx = prev.findIndex((e) => e.id === focusedExercise.id);
      const next = [...prev];
      next.splice(currentIdx + 1, 0, newInstance);
      return next;
    });
    setIsSwapNextModalOpen(false);
    setSwapSearch('');
  };

  const handleTogglePause = () => {
    const nextPaused = !isTimerPausedRef.current;
    const now = Date.now();

    if (nextPaused) {
      // Freeze main workout timer
      if (lastResumeTimeRef.current) {
        accumulatedSecondsRef.current += Math.max(
          0,
          Math.floor((now - lastResumeTimeRef.current) / 1000)
        );
      }
      lastResumeTimeRef.current = null;
      setElapsedSeconds(accumulatedSecondsRef.current);

      // Freeze per-set timer without resetting it
      if (setLastResumeTimeRef.current) {
        setAccumulatedSecsRef.current += Math.max(
          0,
          Math.floor((now - setLastResumeTimeRef.current) / 1000)
        );
      } else {
        setAccumulatedSecsRef.current = currentSetSeconds;
      }
      setLastResumeTimeRef.current = null;
      setCurrentSetSeconds(setAccumulatedSecsRef.current);

      // Freeze rest countdown if active
      if (isRestActive && restEndTimeRef.current) {
        const remaining = Math.max(0, Math.ceil((restEndTimeRef.current - now) / 1000));
        setRestRemainingSecs(remaining);
        restEndTimeRef.current = null;
      }
    } else {
      // Resume main workout timer
      lastResumeTimeRef.current = now;

      // Resume per-set timer from accumulated seconds (never resets!)
      if (focusPhase === 'executing') {
        setLastResumeTimeRef.current = now;
      }

      // Resume rest countdown from frozen remaining seconds
      if (isRestActive && restRemainingSecs > 0) {
        restEndTimeRef.current = now + restRemainingSecs * 1000;
      }
    }

    isTimerPausedRef.current = nextPaused;
    setIsTimerPaused(nextPaused);
  };

  // --- FINISH WORKOUT ACTION ---
  const handleFinishWorkout = async () => {
    if (!user) return;

    if (completedSetsCount === 0) {
      alert('Marque ao menos uma série como concluída (✓) para finalizar o treino.');
      return;
    }

    setIsFinishing(true);
    try {
      if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
      isFinishedRef.current = true;
      setIsWorkoutCompleted(true);
      handleSkipRestTimer();

      const now = new Date();
      const sessionId = `workout_${now.getTime()}_${Math.random().toString(36).substring(2, 6)}`;
      const finalDuration = elapsedSeconds;

      if (user.uid !== 'preview_user_uid') {
        const logPromises: Promise<any>[] = [];
        exercises.forEach((ex) => {
          const validSets = ex.sets.filter(
            (s) =>
              s.completed &&
              typeof s.cargaKg === 'number' &&
              s.cargaKg > 0 &&
              typeof s.reps === 'number' &&
              s.reps > 0
          );
          if (validSets.length === 0) return;

          const sortedSets = [...validSets].sort((a, b) => {
            const oneRmA = calculate1RM(a.cargaKg as number, a.reps as number);
            const oneRmB = calculate1RM(b.cargaKg as number, b.reps as number);
            if (oneRmB !== oneRmA) return oneRmB - oneRmA;
            return (b.cargaKg as number) - (a.cargaKg as number);
          });

          const peakSet = sortedSets[0];
          const peakOneRm = calculate1RM(peakSet.cargaKg as number, peakSet.reps as number);

          const allSetsData = validSets.map((s) => ({
            setNumber: s.setNumber,
            cargaKg: s.cargaKg as number,
            reps: s.reps as number,
            oneRmCalculado: Number(calculate1RM(s.cargaKg as number, s.reps as number).toFixed(2)),
            isPeak: s.id === peakSet.id
          }));

          logPromises.push(
            addDoc(collection(db, 'strength_logs'), {
              userId: user.uid,
              exerciseId: ex.exerciseId,
              muscleGroup: ex.muscleGroup,
              cargaKg: peakSet.cargaKg,
              reps: peakSet.reps,
              oneRmCalculado: Number(peakOneRm.toFixed(2)),
              data: now,
              sessionId: sessionId,
              setNumber: peakSet.setNumber,
              allSets: allSetsData,
              totalSetsCompleted: validSets.length
            })
          );
        });

        await Promise.all(logPromises);

        await addDoc(collection(db, 'workout_sessions'), {
          userId: user.uid,
          sessionId: sessionId,
          title: workoutTitle,
          durationSeconds: finalDuration,
          activeSeconds: activeSecondsTotal,
          restSeconds: restSecondsTotal,
          totalVolumeKg: totalVolumeKg,
          completedSetsCount: completedSetsCount,
          exercisesCount: exercises.length,
          exerciseNames: exercises.map((e) => e.nomeExercicio),
          data: now
        });
      }

      if (storageKey) {
        localStorage.removeItem(storageKey);
      }

      setExercises([]);
      setIsFinishModalOpen(false);
      router.replace('/dashboard');
    } catch (err) {
      console.error('Error saving finished workout:', err);
      isFinishedRef.current = false;
      setIsWorkoutCompleted(false);
      alert('Houve um erro ao salvar o treino. Tente novamente.');
    } finally {
      setIsFinishing(false);
    }
  };

  const handleDiscardWorkout = () => {
    isFinishedRef.current = true;
    setIsWorkoutCompleted(true);
    if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
    if (storageKey) {
      localStorage.removeItem(storageKey);
    }
    setExercises([]);
    router.replace('/dashboard');
  };

  // --- TEMPLATE ACTIONS ---
  const handleOpenSaveTemplateModal = () => {
    if (exercises.length === 0) {
      alert('Adicione ao menos um exercício antes de salvar o treino.');
      return;
    }
    setTemplateNameInput(workoutTitle || 'Treino do Dia');
    const detected = Array.from(new Set(exercises.map((e) => e.muscleGroup).filter(Boolean)));
    setSelectedMuscleGroups(detected.length > 0 ? detected : ['Peito']);
    setSaveSuccessMessage(null);
    setIsSaveTemplateModalOpen(true);
  };

  const handleToggleMuscleGroup = (mg: string) => {
    setSelectedMuscleGroups((prev) =>
      prev.includes(mg) ? prev.filter((m) => m !== mg) : [...prev, mg]
    );
  };

  const handleSaveTemplate = async () => {
    if (!user) return;
    if (!templateNameInput.trim()) {
      alert('Por favor, informe o nome do treino.');
      return;
    }
    if (selectedMuscleGroups.length === 0) {
      alert('Selecione ao menos um grupo muscular.');
      return;
    }
    if (exercises.length === 0) {
      alert('Adicione ao menos um exercício antes de salvar o treino.');
      return;
    }

    setIsSavingTemplate(true);
    try {
      const templateData = {
        userId: user.uid,
        title: templateNameInput.trim(),
        muscleGroups: selectedMuscleGroups,
        exercises: exercises.map((ex) => ({
          exerciseId: ex.exerciseId,
          nomeExercicio: ex.nomeExercicio,
          muscleGroup: ex.muscleGroup,
          thumbnailUrl: ex.thumbnailUrl || '',
          gifUrl: ex.gifUrl || '',
          description: ex.description || '',
          sets: ex.sets.map((s) => ({
            setNumber: s.setNumber,
            cargaKg: typeof s.cargaKg === 'number' ? s.cargaKg : '',
            reps: typeof s.reps === 'number' ? s.reps : ''
          }))
        })),
        createdAt: new Date(),
        updatedAt: new Date()
      };

      if (user.uid !== 'preview_user_uid') {
        await addDoc(collection(db, 'saved_workouts'), templateData);
      }
      setWorkoutTitle(templateNameInput.trim());
      setSaveSuccessMessage('Treino salvo com sucesso!');
      setTimeout(() => {
        setIsSaveTemplateModalOpen(false);
        setSaveSuccessMessage(null);
      }, 1000);
    } catch (err) {
      console.error('Error saving workout template:', err);
      alert('Houve um erro ao salvar o treino. Tente novamente.');
    } finally {
      setIsSavingTemplate(false);
    }
  };

  const handleOpenLoadWorkoutModal = async () => {
    if (!user) return;
    setIsLoadTemplateModalOpen(true);
    setIsLoadingTemplates(true);
    try {
      const list = await fetchAndEnsureSavedWorkouts(user.uid);
      setSavedTemplates(list);
    } catch (err) {
      console.error('Error fetching saved workouts:', err);
    } finally {
      setIsLoadingTemplates(false);
    }
  };

  const handleSelectTemplateToLoad = (template: SavedWorkoutTemplate) => {
    if (exercises.length > 0) {
      const confirmReplace = confirm(
        `Carregar "${template.title}" substituirá os exercícios atuais da tela. Deseja continuar?`
      );
      if (!confirmReplace) return;
    }

    setWorkoutTitle(template.title);

    const reconstructedExercises: ActiveExercise[] = template.exercises.map((savedEx, idx) => {
      const past = latestLogsCache[savedEx.exerciseId];
      const prevRef = past ? `${past.cargaKg}kg × ${past.reps}` : undefined;
      const guide = getExerciseGuide({ id: savedEx.exerciseId, name: savedEx.nomeExercicio });

      const setsData =
        Array.isArray(savedEx.sets) && savedEx.sets.length > 0
          ? savedEx.sets
          : [
              { setNumber: 1, cargaKg: '', reps: 10 },
              { setNumber: 2, cargaKg: '', reps: 10 },
              { setNumber: 3, cargaKg: '', reps: 10 }
            ];

      return {
        id: `ex_${Date.now()}_${idx}_${Math.random().toString(36).substring(2, 6)}`,
        exerciseId: savedEx.exerciseId,
        nomeExercicio: guide.nome || savedEx.nomeExercicio,
        muscleGroup: savedEx.muscleGroup || guide.muscleGroup || '',
        thumbnailUrl: guide.thumbnailUrl || savedEx.thumbnailUrl,
        gifUrl: guide.gifUrl || savedEx.gifUrl,
        description: savedEx.description || guide.description,
        sets: setsData.map((s, sIdx) => {
          const finalCarga: number | '' =
            typeof s.cargaKg === 'number' ? s.cargaKg : past ? past.cargaKg : '';
          const finalReps: number | '' =
            typeof s.reps === 'number' ? s.reps : past ? past.reps : 10;
          return {
            id: `set_${idx}_${sIdx}_${Date.now()}_${Math.random().toString(36).substring(2, 5)}`,
            setNumber: s.setNumber || sIdx + 1,
            cargaKg: finalCarga,
            reps: finalReps,
            completed: false,
            previousRef: prevRef
          };
        })
      };
    });

    setExercises(reconstructedExercises);
    setActiveExerciseId(reconstructedExercises[0]?.id || null);
    setIsWorkoutStarted(false);
    setIsTimerPaused(false);
    setElapsedSeconds(0);
    accumulatedSecondsRef.current = 0;
    lastResumeTimeRef.current = null;
    setIsLoadTemplateModalOpen(false);
  };

  const handleDeleteSavedTemplate = async (templateId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!confirm('Deseja realmente excluir este treino salvo?')) return;

    setDeletingTemplateId(templateId);
    try {
      await deleteDoc(doc(db, 'saved_workouts', templateId));
      setSavedTemplates((prev) => prev.filter((t) => t.id !== templateId));
    } catch (err) {
      console.error('Error deleting saved workout:', err);
      alert('Erro ao excluir treino salvo.');
    } finally {
      setDeletingTemplateId(null);
    }
  };

  return (
    <div
      className={`min-h-screen bg-[#100F0F] text-[#f8fafc] ${
        isWorkoutStarted ? 'pb-12' : 'pb-36'
      } transition-colors`}
    >
      {/* TOP WORKOUT HUD (STICKY CONTEXT) */}
      <header className="sticky top-0 z-30 -mx-4 -mt-6 backdrop-blur-[24px] bg-[#100F0F]/95 border-b border-white/[0.08] px-[16px] py-[12px] shadow-[0px_4px_6px_-1px_rgba(0,0,0,0.1)]">
        <div className="max-w-md mx-auto flex flex-col gap-[10px]">
          {isWorkoutStarted ? (
            /* ACTIVE WORKOUT HEADER: Timer + Pausar + Finalizar (No workout title clutter) */
            <div className="flex items-center justify-between w-full gap-2">
              <div className="flex items-center gap-2">
                <span className="relative flex w-[8px] h-[8px] shrink-0">
                  {!isTimerPaused && (
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#d3e156] opacity-75" />
                  )}
                  <span
                    className={`relative inline-flex rounded-full w-[8px] h-[8px] ${
                      isTimerPaused ? 'bg-[#f59e0b]' : 'bg-[#d3e156]'
                    }`}
                  />
                </span>
                <span className="font-mono font-bold text-[18px] tracking-[0.5px] leading-none text-[#f8fafc]">
                  {formatTimerHud(elapsedSeconds)}
                </span>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleTogglePause}
                  className="bg-[#151413] hover:bg-white/[0.08] border border-white/[0.12] px-3 py-1.5 rounded-full font-semibold text-[12px] text-[#f8fafc] flex items-center gap-1.5 transition-colors"
                >
                  {isTimerPaused ? (
                    <>
                      <Play className="w-3 h-3 fill-current text-[#d3e156]" />
                      <span>Retomar</span>
                    </>
                  ) : (
                    <>
                      <Pause className="w-3 h-3" />
                      <span>Pausar</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setIsFinishModalOpen(true)}
                  className="bg-[#f8fafc] hover:bg-white px-3.5 py-1.5 rounded-full font-semibold text-[12px] text-[#100F0F] transition-colors"
                >
                  Finalizar
                </button>
              </div>
            </div>
          ) : (
            /* PREPARATION HEADER: Editable Workout Title + Timer + Salvar + Descartar */
            <div className="flex items-center justify-between w-full gap-2">
              <div className="flex flex-col gap-[2px] items-start min-w-0 flex-1">
                <div className="flex items-center gap-[6px] w-full">
                  {isEditingTitle ? (
                    <input
                      ref={titleInputRef}
                      type="text"
                      value={workoutTitle}
                      onChange={(e) => setWorkoutTitle(e.target.value)}
                      onBlur={() => setIsEditingTitle(false)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') setIsEditingTitle(false);
                      }}
                      className="bg-[#151413] border-[#f59e0b]/50 text-[#f8fafc] font-bold text-[15px] leading-[20px] px-2 py-0.5 rounded-[6px] border focus:outline-none w-full max-w-[240px]"
                      autoFocus
                    />
                  ) : (
                    <h1
                      onClick={() => setIsEditingTitle(true)}
                      className="font-bold text-[#f8fafc] text-[15px] leading-[20px] truncate cursor-pointer"
                    >
                      {workoutTitle}
                    </h1>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setIsEditingTitle(true);
                      setTimeout(() => titleInputRef.current?.focus(), 20);
                    }}
                    className="text-[#64748b] hover:text-[#f8fafc] transition-colors shrink-0 p-0.5"
                    title="Editar nome do treino"
                  >
                    <Pencil className="w-[12px] h-[12px]" />
                  </button>
                </div>

                <div className="flex items-center gap-[6px]">
                  <span className="relative flex w-[8px] h-[8px] shrink-0">
                    <span className="relative inline-flex rounded-full w-[8px] h-[8px] bg-[#64748b]" />
                  </span>
                  <span className="font-mono font-bold text-[12px] tracking-[0.6px] leading-[16px] text-[#94a3b8]">
                    {formatTimerHud(elapsedSeconds)}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {exercises.length > 0 && (
                  <button
                    type="button"
                    onClick={handleOpenSaveTemplateModal}
                    className="bg-[#151413] hover:bg-white/[0.06] border border-white/[0.08] text-[#f8fafc] px-[8px] py-[4px] rounded-[6px] font-semibold text-[12px] leading-[16px] transition-colors flex items-center gap-1"
                    title="Salvar esta ficha de treino"
                  >
                    <Bookmark className="w-3 h-3" />
                    <span>Salvar</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIsDiscardConfirmOpen(true)}
                  className="bg-[#151413] hover:bg-white/[0.06] border border-white/[0.08] px-[8px] py-[4px] rounded-[6px] font-semibold text-[#ff6e61] text-[12px] leading-[16px] transition-colors"
                >
                  Descartar
                </button>
              </div>
            </div>
          )}

          {/* Workout Progress Bar (Figma Node 30:1418) */}
          <div className="flex flex-col gap-[4px] w-full">
            <div className="flex items-center justify-between w-full">
              <span className="font-bold text-[#64748b] text-[10px] tracking-[0.8px] uppercase leading-[14px]">
                PROGRESSO DO VOLUME
              </span>
              <span
                className={`font-mono font-bold text-[10px] tracking-[0.8px] uppercase leading-[14px] ${
                  isContrast ? 'text-[#f8fafc]' : 'text-[#d3e156]'
                }`}
              >
                {completedSetsCount} DE {totalSetsCount} SÉRIES ({progressPercent}%)
              </span>
            </div>
            <div
              className={`${
                isContrast ? 'bg-[#151413]' : 'bg-[#202017]'
              } h-[6px] w-full rounded-full overflow-hidden`}
            >
              <div
                className={`${
                  isContrast ? 'bg-white' : 'bg-[#d3e156]'
                } h-full rounded-full shadow-[0px_0px_12px_0px_rgba(211,225,86,0.6)] transition-all duration-300`}
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>
        </div>
      </header>

      {/* MAIN WORKOUT CONTENT */}
      <main className="max-w-md mx-auto pt-[16px] space-y-[16px]">
        {/* Section - Métricas da sessão (2 Cards without Volume in kg - Figma Node 30:1190) */}
        <section className="grid grid-cols-2 gap-[8px] w-full">
          {/* Card 1: EXERCÍCIOS */}
          <div
            className={`${
              isContrast ? 'bg-black' : 'bg-[rgba(32,32,23,0.7)]'
            } p-[10px] rounded-[12px] flex flex-col items-start justify-between transition-colors`}
          >
            <div className="flex items-center gap-[4px]">
              <Dumbbell className="w-[10px] h-[10px] text-[#64748b]" />
              <span className="font-bold text-[#64748b] text-[10px] tracking-[0.5px] uppercase leading-[14px]">
                EXERCÍCIOS
              </span>
            </div>
            <div className="pt-[4px] flex items-baseline gap-[3px]">
              <span
                className={`font-heading font-semibold text-[18px] tracking-[-0.45px] leading-[24px] ${
                  isContrast ? 'text-[#ffb95f]' : 'text-[#d3e156]'
                }`}
              >
                {completedExercisesCount}
              </span>
              <span className="font-heading font-semibold text-[#64748b] text-[13px] tracking-[-0.45px] leading-[24px]">
                / {exercises.length}
              </span>
            </div>
          </div>

          {/* Card 2: SÉRIES CONCLUÍDAS */}
          <div
            className={`${
              isContrast ? 'bg-black' : 'bg-[rgba(32,32,23,0.7)]'
            } p-[10px] rounded-[12px] flex flex-col items-start justify-between transition-colors`}
          >
            <div className="flex items-center gap-[4px]">
              <Flame className="w-[10px] h-[10px] text-[#64748b]" />
              <span className="font-bold text-[#64748b] text-[10px] tracking-[0.5px] uppercase leading-[14px]">
                SÉRIES FEITAS
              </span>
            </div>
            <div className="pt-[4px] flex items-baseline gap-[3px]">
              <span className="font-heading font-semibold text-[#f8fafc] text-[18px] tracking-[-0.45px] leading-[24px]">
                {completedSetsCount}
              </span>
              <span className="font-heading font-semibold text-[#64748b] text-[13px] tracking-[-0.45px] leading-[24px]">
                / {totalSetsCount}
              </span>
            </div>
          </div>
        </section>

        {/* Empty State when starting a brand new workout from scratch */}
        {exercises.length === 0 && (
          <div
            className={`${
              isContrast
                ? 'bg-[#151413] bg-[linear-gradient(0deg,rgba(255,255,255,0.02),rgba(255,255,255,0.02))]'
                : 'bg-[#202017]'
            } rounded-[16px] p-[24px] text-center space-y-[12px] transition-colors`}
          >
            <div
              className={`w-[48px] h-[48px] rounded-[12px] ${
                isContrast
                  ? 'bg-[rgba(255,185,95,0.15)] text-[#ffb95f]'
                  : 'bg-[rgba(211,225,86,0.1)] text-[#d3e156]'
              } flex items-center justify-center mx-auto`}
            >
              <Dumbbell className="w-[24px] h-[24px]" />
            </div>
            <div className="space-y-[4px]">
              <h2 className="font-heading font-semibold text-[#f8fafc] text-[18px] uppercase">
                Monte sua Ficha de Treino
              </h2>
              <p className="text-[12px] text-[#94a3b8] leading-[18px] max-w-xs mx-auto">
                Adicione o primeiro exercício abaixo ou carregue uma ficha salva para começar.
              </p>
            </div>
            <div className="pt-[4px] flex flex-col gap-[8px]">
              <button
                type="button"
                onClick={() => setIsAddExerciseModalOpen(true)}
                className={`${
                  isContrast
                    ? 'bg-[#ffb95f] hover:bg-[#f59e0b] text-[#151413]'
                    : 'bg-[#d3e156] hover:bg-[#c2cf46] text-[#100F0F]'
                } font-heading font-semibold text-[16px] uppercase tracking-[0.4px] py-[12px] px-[16px] rounded-full flex items-center justify-center gap-[8px] transition-transform active:scale-[0.98]`}
              >
                <Plus className="w-[16px] h-[16px] stroke-[2.5]" />
                <span>Adicionar Exercício</span>
              </button>
              <button
                type="button"
                onClick={handleOpenLoadWorkoutModal}
                className={`${
                  isContrast
                    ? 'bg-black hover:bg-[#1c1c13]'
                    : 'bg-[#2a2b21] hover:bg-[#323328]'
                } text-[#f8fafc] font-medium text-[12px] py-[10px] px-[16px] rounded-full flex items-center justify-center gap-[6px] transition-colors`}
              >
                <FolderDown
                  className={`w-[14px] h-[14px] ${
                    isContrast ? 'text-[#ffb95f]' : 'text-[#d3e156]'
                  }`}
                />
                <span>Carregar Ficha Salva</span>
              </button>
            </div>
          </div>
        )}

        {/* ===================================================================
            INTERACTIVE FOCUS PLAYER (Shown when workout is started)
           =================================================================== */}
        {isWorkoutStarted && focusedExercise && (() => {
          const completedSetsInFocused = focusedExercise.sets.filter((s) => s.completed);
          const nextIncompleteSet = focusedExercise.sets.find((s) => !s.completed);
          const restingSet =
            restingSetId ? focusedExercise.sets.find((s) => s.id === restingSetId) : null;
          const activeSetNumber =
            focusPhase === 'resting' && restingSet
              ? restingSet.setNumber
              : nextIncompleteSet
              ? nextIncompleteSet.setNumber
              : focusedExercise.sets.length;
          const isExerciseFinished =
            focusPhase === 'exercise_done' ||
            (focusPhase !== 'resting' && !nextIncompleteSet);
          const isRestFinished =
            focusPhase === 'resting' && (!isRestActive || restRemainingSecs <= 0);
          const restProgressPct =
            restDuration > 0
              ? Math.max(0, Math.min(100, ((restDuration - restRemainingSecs) / restDuration) * 100))
              : 100;
          const past = latestLogsCache[focusedExercise.exerciseId];

          return (
            <section className="bg-[#151413] border border-white/[0.08] rounded-[20px] p-5 space-y-5 shadow-2xl">
              {/* Top Meta Row: Exercise Index & Set Badge */}
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold uppercase tracking-[0.8px] text-[#94a3b8]">
                  Exercício {focusedExerciseIndex + 1} de {exercises.length}
                </span>
                <span
                  className={`text-[10px] font-bold uppercase px-2.5 py-0.5 rounded-full ${
                    isExerciseFinished
                      ? 'bg-[#d3e156]/15 text-[#d3e156] border border-[#d3e156]/30'
                      : focusPhase === 'resting'
                      ? 'bg-white/[0.08] text-[#f8fafc] border border-white/[0.14]'
                      : 'bg-white/[0.06] text-[#f8fafc] border border-white/[0.08]'
                  }`}
                >
                  {isExerciseFinished
                    ? `Concluído • ${focusedExercise.sets.length}/${focusedExercise.sets.length} séries`
                    : focusPhase === 'resting'
                    ? `Descanso • Série ${activeSetNumber}/${focusedExercise.sets.length}`
                    : `Série ${activeSetNumber} de ${focusedExercise.sets.length}`}
                </span>
              </div>

              {/* Hero Timer Block (Resets to 00:00 each set; top header timer runs continuously) */}
              <div className="bg-[#100F0F] border border-white/[0.08] rounded-[16px] p-4 text-center space-y-2">
                {focusPhase === 'resting' ? (
                  <>
                    <span
                      className={`text-[10px] font-bold uppercase tracking-[1px] block ${
                        isRestFinished ? 'text-[#d3e156]' : 'text-[#94a3b8]'
                      }`}
                    >
                      {isRestFinished ? 'DESCANSO FINALIZADO!' : 'CRONÔMETRO DE DESCANSO'}
                    </span>
                    <div
                      className={`font-mono font-bold text-[46px] leading-none tracking-tight ${
                        isRestFinished ? 'text-[#d3e156]' : 'text-[#f8fafc]'
                      }`}
                    >
                      {formatRestTime(restRemainingSecs)}
                    </div>
                    <div className="w-full h-1.5 bg-white/[0.08] rounded-full overflow-hidden mt-2">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          isRestFinished ? 'bg-[#d3e156]' : 'bg-[#f8fafc]'
                        }`}
                        style={{ width: `${restProgressPct}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-center gap-2 pt-1.5">
                      <button
                        type="button"
                        onClick={() => handleAddRestSeconds(15)}
                        className="px-2.5 py-1 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-[#94a3b8] hover:text-white text-[11px] font-mono font-semibold transition-colors"
                      >
                        +15s
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAddRestSeconds(30)}
                        className="px-2.5 py-1 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-[#94a3b8] hover:text-white text-[11px] font-mono font-semibold transition-colors"
                      >
                        +30s
                      </button>
                      <button
                        type="button"
                        onClick={() => startInlineRestTimer(restDuration)}
                        className="px-2.5 py-1 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-[#94a3b8] hover:text-white text-[11px] font-semibold flex items-center gap-1 transition-colors"
                      >
                        <RotateCcw className="w-3 h-3" /> Reiniciar
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <span className="text-[10px] font-bold uppercase tracking-[1px] text-[#94a3b8] block">
                      {isExerciseFinished
                        ? 'SÉRIES CONCLUÍDAS'
                        : `TEMPO DA SÉRIE ${activeSetNumber}`}
                    </span>
                    <div className="font-mono font-bold text-[44px] leading-none tracking-tight text-[#f8fafc]">
                      {isExerciseFinished
                        ? formatTimerHud(elapsedSeconds)
                        : formatRestTime(currentSetSeconds)}
                    </div>
                    <div className="flex items-center justify-center gap-2 pt-1">
                      <span className="text-[11px] text-[#64748b]">Descanso:</span>
                      <div className="flex items-center gap-1">
                        {REST_PRESETS.map((p) => (
                          <button
                            key={p.seconds}
                            type="button"
                            onClick={() => setRestDuration(p.seconds)}
                            className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold transition-colors ${
                              restDuration === p.seconds
                                ? 'bg-[#f8fafc] text-[#100F0F]'
                                : 'bg-white/[0.06] text-[#94a3b8] hover:text-white'
                            }`}
                          >
                            {p.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </>
                )}
              </div>

              {/* Current Exercise Header with Left GIF Play Button */}
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => handleOpenExerciseGuide(focusedExercise)}
                  aria-label={`Ver execução de ${focusedExercise.nomeExercicio}`}
                  title="Ver execução (GIF)"
                  className="w-[44px] h-[44px] rounded-[12px] bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.12] text-[#f8fafc] flex items-center justify-center shrink-0 transition-transform active:scale-95"
                >
                  <Play className="w-4 h-4 fill-current ml-0.5" />
                </button>
                <div className="min-w-0 flex-1">
                  <h2 className="font-heading font-bold text-[#f8fafc] text-[20px] leading-[24px] uppercase truncate">
                    {focusedExercise.nomeExercicio}
                  </h2>
                  <div className="flex items-center gap-2 text-[11px] text-[#94a3b8] mt-0.5">
                    <span className="font-semibold text-[#cbd5e1]">{focusedExercise.muscleGroup}</span>
                    {past && (
                      <>
                        <span className="text-[#64748b]">•</span>
                        <span className="font-mono">
                          Última: {past.cargaKg}kg × {past.reps}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* Completed Sets Pills Strip */}
              <div className="flex items-center gap-1.5 flex-wrap">
                {focusedExercise.sets.map((s) => {
                  const isCurrentResting = focusPhase === 'resting' && restingSetId === s.id;
                  const isCurrentExecuting =
                    focusPhase === 'executing' && nextIncompleteSet?.id === s.id;
                  return (
                    <span
                      key={s.id}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-mono font-semibold border ${
                        s.completed
                          ? 'bg-[#d3e156]/15 border-[#d3e156]/35 text-[#d3e156]'
                          : isCurrentResting
                          ? 'bg-white/[0.1] border-white/30 text-[#f8fafc]'
                          : isCurrentExecuting
                          ? 'bg-white/[0.08] border-white/25 text-[#f8fafc]'
                          : 'bg-[#100F0F] border-white/[0.06] text-[#64748b]'
                      }`}
                    >
                      S{s.setNumber}
                      {s.completed && s.cargaKg !== '' && s.reps !== ''
                        ? ` • ${s.cargaKg}kg×${s.reps}`
                        : ''}
                    </span>
                  );
                })}
              </div>

              {/* RESTING PHASE: Weight & Reps Input for the Set Just Completed */}
              {focusPhase === 'resting' && (
                <div className="bg-[#100F0F] border border-white/[0.12] rounded-[14px] p-4 space-y-3 animate-in fade-in duration-200">
                  <div>
                    <span className="text-[11px] font-bold uppercase tracking-[0.6px] text-[#f8fafc] block">
                      Registro da série {activeSetNumber} realizada
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[10px] font-bold uppercase tracking-wider text-[#94a3b8] mb-1">
                        Peso (kg)
                      </label>
                      <input
                        type="number"
                        inputMode="decimal"
                        step="0.5"
                        value={restLogWeight}
                        onChange={(e) => setRestLogWeight(e.target.value)}
                        placeholder="0"
                        className="w-full h-[46px] bg-[#151413] border border-white/[0.12] focus:border-[#f8fafc] rounded-[12px] px-3 text-center font-mono font-bold text-[18px] text-[#f8fafc] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase tracking-wider text-[#94a3b8] mb-1">
                        Repetições
                      </label>
                      <input
                        type="number"
                        inputMode="numeric"
                        value={restLogReps}
                        onChange={(e) => setRestLogReps(e.target.value)}
                        placeholder="0"
                        className="w-full h-[46px] bg-[#151413] border border-white/[0.12] focus:border-[#f8fafc] rounded-[12px] px-3 text-center font-mono font-bold text-[18px] text-[#f8fafc] focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* ACTION BUTTONS BY PHASE */}
              {isExerciseFinished ? (
                /* STATE B: ALL SETS FINISHED -> 3 BUTTONS (Swap Circle + Próximo Exercício + "Repetição") */
                <div className="space-y-3 pt-1">
                  {nextQueuedExercise ? (
                    <div className="bg-[#100F0F] border border-white/[0.08] rounded-[12px] px-3.5 py-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <span className="block text-[10px] font-bold uppercase tracking-wider text-[#64748b]">
                          Próximo na fila
                        </span>
                        <span className="block text-[13px] font-bold text-[#f8fafc] truncate">
                          {nextQueuedExercise.nomeExercicio}
                        </span>
                      </div>
                      <span className="text-[10px] font-semibold text-[#cbd5e1] bg-white/[0.06] px-2 py-0.5 rounded-full shrink-0">
                        {nextQueuedExercise.muscleGroup}
                      </span>
                    </div>
                  ) : (
                    <div className="bg-[#d3e156]/10 border border-[#d3e156]/30 rounded-[12px] px-3.5 py-2.5 text-center">
                      <span className="text-[12px] font-bold text-[#d3e156]">
                        Todos os exercícios da ficha foram concluídos!
                      </span>
                    </div>
                  )}

                  {/* Row 1: Left Circular Swap Button + Highlight "Próximo Exercício" */}
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => setIsSwapNextModalOpen(true)}
                      aria-label="Trocar próximo exercício"
                      title="Trocar próximo exercício"
                      className="w-[48px] h-[48px] rounded-full bg-[#100F0F] hover:bg-white/[0.08] border border-white/[0.15] text-[#f8fafc] flex items-center justify-center shrink-0 transition-transform active:scale-95"
                    >
                      <ArrowLeftRight className="w-[18px] h-[18px]" />
                    </button>

                    <button
                      type="button"
                      onClick={handleFocusNextExercise}
                      className="flex-1 bg-[#f8fafc] hover:bg-white min-h-[48px] pl-[18px] pr-[8px] py-[8px] rounded-full flex items-center justify-between transition-transform active:scale-[0.98]"
                    >
                      <span className="font-heading font-semibold text-[#100F0F] text-[16px] tracking-[0.4px] uppercase">
                        {nextQueuedExercise ? 'PRÓXIMO EXERCÍCIO' : 'FINALIZAR TREINO'}
                      </span>
                      <span className="w-[32px] h-[32px] rounded-full bg-[#ffb95f] flex items-center justify-center shrink-0">
                        <ArrowRight className="w-[15px] h-[15px] text-[#100F0F] stroke-[2.5]" />
                      </span>
                    </button>
                  </div>

                  {/* Row 2: "+ Repetição" (icon only, no duplicate "+") */}
                  <button
                    type="button"
                    onClick={handleFocusExtraSet}
                    className="w-full py-2.5 px-4 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.12] text-[#f8fafc] font-semibold text-[13px] flex items-center justify-center gap-1.5 transition-colors active:scale-[0.99]"
                  >
                    <Plus className="w-4 h-4 stroke-[2.5]" />
                    <span>Repetição</span>
                  </button>
                </div>
              ) : (
                /* STATE A: EXECUTING OR RESTING -> 2 BUTTONS ("Iniciar Descanso" + "Continuar") */
                <div className="space-y-2.5 pt-1">
                  {focusPhase === 'executing' ? (
                    <>
                      {/* Highlighted "Iniciar Descanso" */}
                      <button
                        type="button"
                        onClick={handleFocusStartRest}
                        className="w-full bg-[#f8fafc] hover:bg-white min-h-[48px] pl-[18px] pr-[8px] py-[8px] rounded-full flex items-center justify-between transition-transform active:scale-[0.98]"
                      >
                        <span className="font-heading font-semibold text-[#100F0F] text-[16px] tracking-[0.4px] uppercase">
                          INICIAR DESCANSO
                        </span>
                        <span className="w-[32px] h-[32px] rounded-full bg-[#ffb95f] flex items-center justify-center shrink-0">
                          <Clock className="w-[15px] h-[15px] text-[#100F0F] stroke-[2.5]" />
                        </span>
                      </button>

                      {/* Lower-emphasis "Continuar" */}
                      <button
                        type="button"
                        onClick={handleFocusContinue}
                        className="w-full min-h-[44px] px-4 py-2.5 rounded-full bg-[#100F0F] hover:bg-white/[0.06] border border-white/[0.12] text-[#94a3b8] hover:text-[#f8fafc] font-semibold text-[13px] flex items-center justify-center gap-2 transition-colors"
                      >
                        <span>Continuar sem descanso</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </>
                  ) : (
                    <>
                      {/* "Continuar": Low emphasis while rest is running -> Filled Highlight when rest finishes! */}
                      <button
                        type="button"
                        onClick={handleFocusContinue}
                        className={
                          isRestFinished
                            ? 'w-full bg-[#f8fafc] hover:bg-white min-h-[48px] pl-[18px] pr-[8px] py-[8px] rounded-full flex items-center justify-between shadow-[0_0_24px_rgba(211,225,86,0.25)] transition-all active:scale-[0.98]'
                            : 'w-full min-h-[46px] px-5 py-2.5 rounded-full bg-[#100F0F] hover:bg-white/[0.06] border border-white/[0.14] text-[#94a3b8] hover:text-[#f8fafc] font-heading font-semibold text-[15px] tracking-[0.4px] uppercase flex items-center justify-center gap-2 transition-all'
                        }
                      >
                        <span
                          className={
                            isRestFinished
                              ? 'font-heading font-semibold text-[#100F0F] text-[16px] tracking-[0.4px] uppercase'
                              : ''
                          }
                        >
                          CONTINUAR
                        </span>
                        {isRestFinished ? (
                          <span className="w-[32px] h-[32px] rounded-full bg-[#d3e156] flex items-center justify-center shrink-0">
                            <ArrowRight className="w-[15px] h-[15px] text-[#100F0F] stroke-[2.5]" />
                          </span>
                        ) : (
                          <ArrowRight className="w-4 h-4" />
                        )}
                      </button>
                    </>
                  )}
                </div>
              )}
            </section>
          );
        })()}

        {/* Toggle Full Checklist during Focus Mode */}
        {isWorkoutStarted && exercises.length > 0 && (
          <button
            type="button"
            onClick={() => setShowFullChecklistInFocus((prev) => !prev)}
            className="w-full py-2.5 px-4 rounded-[12px] bg-[#151413] border border-white/[0.08] text-[12px] font-semibold text-[#94a3b8] hover:text-[#f8fafc] flex items-center justify-between transition-colors"
          >
            <span>
              {showFullChecklistInFocus
                ? 'Ocultar lista completa da ficha'
                : `Ver / editar ficha completa (${completedSetsCount}/${totalSetsCount} séries)`}
            </span>
            <ChevronRight
              className={`w-4 h-4 transition-transform ${
                showFullChecklistInFocus ? 'rotate-90' : ''
              }`}
            />
          </button>
        )}

        {/* EXERCISE LIST STACK (Always visible in prep mode; collapsible during Focus Mode) */}
        {(!isWorkoutStarted || showFullChecklistInFocus) && (
        <div className="flex flex-col gap-[16px] w-full">
          {exercises.map((ex, exIndex) => {
            const completedSetsInEx = ex.sets.filter((s) => s.completed).length;
            const isAllSetsCompleted = ex.sets.length > 0 && completedSetsInEx === ex.sets.length;
            const isActiveCard = activeExerciseId === ex.id;
            const past = latestLogsCache[ex.exerciseId];

            // 1. COMPLETED & MINIMIZED STATE (Figma Node 30:1322)
            if (isAllSetsCompleted && !isActiveCard) {
              // Detect if any set beat the historical PR load or 1RM
              const validCompleted = ex.sets.filter(
                (s) =>
                  s.completed &&
                  typeof s.cargaKg === 'number' &&
                  s.cargaKg > 0 &&
                  typeof s.reps === 'number' &&
                  s.reps > 0
              );
              const sortedBy1RM = [...validCompleted].sort((a, b) => {
                const rmA = calculate1RM(a.cargaKg as number, a.reps as number);
                const rmB = calculate1RM(b.cargaKg as number, b.reps as number);
                if (rmB !== rmA) return rmB - rmA;
                return (b.cargaKg as number) - (a.cargaKg as number);
              });
              const peakSet = sortedBy1RM[0];
              const isNewPr =
                peakSet &&
                past &&
                ((peakSet.cargaKg as number) > past.cargaKg ||
                  calculate1RM(peakSet.cargaKg as number, peakSet.reps as number) >
                    (past.best1RM || calculate1RM(past.cargaKg, past.reps)));

              return (
                <article
                  key={ex.id}
                  onClick={() => setActiveExerciseId(ex.id)}
                  className={`${
                    isContrast
                      ? 'bg-[#151413] bg-[linear-gradient(0deg,rgba(255,255,255,0.02),rgba(255,255,255,0.02))] hover:bg-[#1c1c13]'
                      : 'bg-[rgba(32,32,23,0.6)] hover:bg-[rgba(32,32,23,0.8)]'
                  } rounded-[16px] p-[14px] flex flex-col gap-[10px] w-full cursor-pointer transition-colors`}
                >
                  {/* Header without minimize chevron button */}
                  <div className="flex items-center justify-between w-full">
                    <div className="flex flex-col gap-[2px] items-start min-w-0">
                      <div className="flex items-center gap-[6px] w-full">
                        <h2 className="font-bold text-[#f8fafc] text-[15px] leading-[20px] truncate">
                          {ex.nomeExercicio}
                        </h2>
                        <span className="bg-[#d3e156] text-[#100F0F] rounded-full w-[14px] h-[14px] flex items-center justify-center shrink-0">
                          <Check className="w-[9px] h-[9px] stroke-[3]" />
                        </span>
                      </div>
                      <div className="flex items-center gap-[8px]">
                        <span className="font-bold text-[#64748b] text-[10px] tracking-[0.8px] uppercase leading-[14px]">
                          {ex.muscleGroup}
                        </span>
                        <span className="text-[#64748b] text-[10px]">•</span>
                        <span className="font-normal text-[#94a3b8] text-[12px] leading-[16px]">
                          {ex.sets.length} de {ex.sets.length} séries concluídas
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* PR Celebration Badge Box (Figma Node 30:1345) */}
                  {isNewPr && peakSet && (
                    <div
                      className={`${
                        isContrast ? 'bg-black' : 'bg-[rgba(255,185,95,0.1)]'
                      } rounded-[12px] px-[12px] pt-[8px] pb-[6px] flex items-center justify-between w-full`}
                    >
                      <div className="flex items-center gap-[8px]">
                        <Trophy className="w-[16px] h-[16px] text-[#ffb95f] shrink-0" />
                        <span className="font-normal text-[#ffb95f] text-[12px] leading-[16px]">
                          Novo PR Carga Máxima!
                        </span>
                      </div>
                      <div className="flex items-center gap-[4px]">
                        <span className="font-mono font-bold text-[#ffb95f] text-[15px] leading-[20px]">
                          S{peakSet.setNumber}: {peakSet.cargaKg}kg × {peakSet.reps}
                        </span>
                        <Flame className="w-[14px] h-[14px] text-[#ffb95f] fill-[#ffb95f] shrink-0" />
                      </div>
                    </div>
                  )}

                  {/* Compact Completed Metrics (Figma Node 30:1355) */}
                  <div className="flex items-center justify-between flex-wrap gap-2 px-[4px] pt-[4px] w-full">
                    {ex.sets.map((s) => {
                      const isPeak = peakSet && s.id === peakSet.id && isNewPr;
                      return (
                        <div key={s.id} className="flex items-center gap-[2px]">
                          <span
                            className={`font-mono text-[12px] leading-[16px] ${
                              isPeak ? 'font-bold text-[#ffb95f]' : 'font-normal text-[#64748b]'
                            }`}
                          >
                            S{s.setNumber}: {s.cargaKg || 0}kg × {s.reps || 0}
                          </span>
                          {isPeak && (
                            <Flame className="w-[12px] h-[12px] text-[#ffb95f] fill-[#ffb95f] shrink-0" />
                          )}
                        </div>
                      );
                    })}
                  </div>
                </article>
              );
            }

            // 2. ACTIVE / IN PROGRESS EXPANDED STATE (Figma Node 30:1222)
            if (isActiveCard) {
              const firstIncompleteSetId = ex.sets.find((s) => !s.completed)?.id;

              return (
                <article
                  key={ex.id}
                  className={`${
                    isContrast ? 'bg-[#f4f4f0]' : 'bg-[#202017]'
                  } rounded-[16px] p-[14px] shadow-[0px_10px_15px_-3px_rgba(0,0,0,0.1),0px_4px_6px_-4px_rgba(0,0,0,0.1)] relative overflow-hidden flex flex-col gap-[4px] w-full transition-colors`}
                >
                  {/* Top Glow Accent (Figma Node 30:1223) */}
                  <div
                    className={`absolute top-0 left-0 right-0 h-[4px] ${
                      isContrast
                        ? 'bg-gradient-to-r from-[rgba(255,185,95,0.5)] via-[#ffb95f] to-[rgba(255,185,95,0.5)]'
                        : 'bg-gradient-to-r from-transparent via-[#d3e156] to-transparent'
                    } opacity-90`}
                  />

                  {/* Exercise Card Header (Figma Node 30:1224) */}
                  <div className="flex items-center justify-between pt-[4px] w-full gap-2">
                    <div className="flex flex-col gap-[2px] items-start min-w-0 flex-1 pr-1">
                      <h2
                        className={`font-bold text-[13px] leading-[17px] truncate w-full ${
                          isContrast ? 'text-black' : 'text-[#f8fafc]'
                        }`}
                      >
                        {ex.nomeExercicio}
                      </h2>
                      <div className="flex items-center gap-[6px] min-w-0 max-w-full">
                        <span
                          className={`font-bold text-[9px] tracking-[0.4px] uppercase leading-[13px] truncate ${
                            isContrast ? 'text-[#f59e0b]' : 'text-[#effe6f]'
                          }`}
                        >
                          {ex.muscleGroup}
                        </span>
                        <span className="text-[#64748b] text-[9px] shrink-0">•</span>
                        <span
                          className={`font-normal text-[11px] leading-[14px] shrink-0 ${
                            isContrast ? 'text-[#151413]' : 'text-[#94a3b8]'
                          }`}
                        >
                          {completedSetsInEx}/{ex.sets.length} séries
                        </span>
                      </div>
                    </div>

                    {/* Action Buttons: Reorder (prep) + Assistir execução (▶) + Remover exercício */}
                    <div className="flex items-center gap-[4px] shrink-0">
                      {!isWorkoutStarted && exercises.length > 1 && (
                        <>
                          <button
                            type="button"
                            disabled={exIndex === 0}
                            onClick={() => handleMoveExercise(exIndex, 'up')}
                            className="bg-black hover:bg-[#151413] disabled:opacity-30 text-[#ffb95f] rounded-[8px] w-[28px] h-[32px] flex items-center justify-center transition-colors"
                            title="Mover para cima"
                          >
                            <ArrowUp className="w-[13px] h-[13px]" />
                          </button>
                          <button
                            type="button"
                            disabled={exIndex === exercises.length - 1}
                            onClick={() => handleMoveExercise(exIndex, 'down')}
                            className="bg-black hover:bg-[#151413] disabled:opacity-30 text-[#ffb95f] rounded-[8px] w-[28px] h-[32px] flex items-center justify-center transition-colors"
                            title="Mover para baixo"
                          >
                            <ArrowDown className="w-[13px] h-[13px]" />
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => handleOpenExerciseGuide(ex)}
                        className={`${
                          isContrast
                            ? 'bg-black hover:bg-[#151413] text-[#d3e156]'
                            : 'bg-[#393a2f] hover:bg-[#46483b] text-[#d3e156]'
                        } rounded-[8px] w-[32px] h-[32px] flex items-center justify-center transition-colors`}
                        title="Assistir execução (GIF e instruções)"
                      >
                        <Play className="w-[11px] h-[11px] fill-current" />
                      </button>

                      <button
                        type="button"
                        onClick={() => handleRemoveExercise(ex.id)}
                        className={`${
                          isContrast
                            ? 'bg-black hover:bg-[#151413] text-[#94a3b8] hover:text-[#ff6e61]'
                            : 'bg-[#393a2f] hover:bg-[#46483b] text-[#94a3b8] hover:text-[#ff6e61]'
                        } rounded-[8px] w-[32px] h-[32px] flex items-center justify-center transition-colors`}
                        title="Remover exercício da ficha"
                      >
                        <Trash2 className="w-[13px] h-[13px]" />
                      </button>
                    </div>
                  </div>

                  {/* Set Table Header (Figma Node 30:1248) */}
                  <div
                    className={`grid grid-cols-12 gap-[6px] pt-[14px] pb-[4px] px-[8px] w-full text-[10px] font-bold uppercase tracking-[0.8px] leading-[14px] ${
                      isContrast ? 'text-[rgba(13,17,23,0.8)]' : 'text-[#64748b]'
                    }`}
                  >
                    <div className="col-span-2 text-left">SÉRIE</div>
                    <div className="col-span-3 text-left">ANTERIOR</div>
                    <div className="col-span-3 text-center">CARGA (KG)</div>
                    <div className="col-span-2 text-center">REPS</div>
                    <div className="col-span-2 text-right">STATUS</div>
                  </div>

                  {/* Sets Rows (Figma Node 30:1259) */}
                  <div className="flex flex-col gap-[6px] pb-[8px] w-full">
                    {ex.sets.map((set) => {
                      const isCurrentTarget = set.id === firstIncompleteSetId;

                      return (
                        <div
                          key={set.id}
                          className={`grid grid-cols-12 gap-[6px] items-center p-[8px] rounded-[12px] relative transition-all ${
                            set.completed
                              ? 'bg-[rgba(57,58,47,0.7)]'
                              : isCurrentTarget
                              ? 'bg-[#393a2f] shadow-[inset_0px_0px_0px_1px_rgba(211,225,86,0.4)]'
                              : isContrast
                              ? 'bg-[rgba(57,58,47,0.55)]'
                              : 'bg-[rgba(57,58,47,0.4)]'
                          }`}
                        >
                          {/* Set Number Circle */}
                          <div className="col-span-2 flex items-center">
                            <span
                              className={`w-[20px] h-[20px] rounded-full flex items-center justify-center font-mono font-bold text-[11px] leading-[20px] ${
                                isCurrentTarget
                                  ? isContrast
                                    ? 'bg-[#f59e0b] text-[#49240a] shadow-[0px_0px_3px_rgba(255,185,95,0.8)]'
                                    : 'bg-[#d3e156] text-[#2e3300] shadow-[0px_0px_3px_rgba(211,225,86,0.5)]'
                                  : isContrast
                                  ? 'bg-[#151413] text-[#94a3b8]'
                                  : 'bg-[#202017] text-[#94a3b8]'
                              }`}
                            >
                              {set.setNumber}
                            </span>
                          </div>

                          {/* Previous Reference */}
                          <div className="col-span-3 flex items-center">
                            <span
                              className={`font-mono text-[12px] leading-[16px] truncate ${
                                isContrast
                                  ? 'text-[#f8fafc]'
                                  : isCurrentTarget
                                  ? 'text-[#f8fafc]'
                                  : 'text-[#64748b]'
                              }`}
                            >
                              {set.previousRef || '—'}
                            </span>
                          </div>

                          {/* Weight Input */}
                          <div className="col-span-3 relative">
                            <input
                              type="number"
                              step="0.5"
                              min="0"
                              placeholder="0"
                              value={set.cargaKg}
                              onChange={(e) =>
                                handleUpdateSet(ex.id, set.id, 'cargaKg', e.target.value)
                              }
                              className={`w-full px-[6px] py-[4px] rounded-[8px] text-center font-mono font-bold text-[14px] leading-[20px] focus:outline-none ${
                                isCurrentTarget
                                  ? isContrast
                                    ? 'bg-[#090d16] text-[#f59e0b] shadow-[inset_0px_1px_3px_0px_rgba(0,0,0,0.8)]'
                                    : 'bg-[#090d16] text-[#effe6f] shadow-[inset_0px_1px_3px_0px_rgba(0,0,0,0.8)]'
                                  : 'bg-[rgba(9,13,22,0.6)] text-[#f8fafc]'
                              }`}
                            />
                            {isCurrentTarget && (
                              <span
                                className={`absolute -top-[3px] -right-[3px] w-[8px] h-[8px] rounded-full ${
                                  isContrast ? 'bg-[#ffb95f]' : 'bg-[#effe6f]'
                                }`}
                              />
                            )}
                          </div>

                          {/* Reps Input */}
                          <div className="col-span-2">
                            <input
                              type="number"
                              step="1"
                              min="0"
                              placeholder="0"
                              value={set.reps}
                              onChange={(e) =>
                                handleUpdateSet(ex.id, set.id, 'reps', e.target.value)
                              }
                              className={`w-full p-[4px] rounded-[8px] text-center font-mono font-bold text-[14px] leading-[20px] focus:outline-none ${
                                isCurrentTarget
                                  ? 'bg-[#090d16] text-[#f8fafc] shadow-[inset_0px_1px_3px_0px_rgba(0,0,0,0.8)]'
                                  : 'bg-[rgba(9,13,22,0.6)] text-[#f8fafc]'
                              }`}
                            />
                          </div>

                          {/* Complete Check Button */}
                          <div className="col-span-2 flex items-center justify-end">
                            <button
                              type="button"
                              onClick={() => handleToggleSetComplete(ex.id, set.id)}
                              className={`w-[32px] h-[32px] rounded-[8px] flex items-center justify-center transition-all active:scale-90 ${
                                set.completed
                                  ? isContrast
                                    ? 'bg-[#ffb95f] text-[#151413] shadow-[0px_0px_5px_rgba(255,185,95,0.4)]'
                                    : 'bg-[#d3e156] text-[#100F0F] shadow-[0px_0px_5px_rgba(211,225,86,0.35)]'
                                  : 'bg-[#090d16] text-[#64748b] hover:text-[#f8fafc]'
                              }`}
                              title={set.completed ? 'Desmarcar série' : 'Concluir série'}
                            >
                              <Check className="w-[14px] h-[14px] stroke-[2.8]" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Add Set Auxiliary Button (Figma Node 30:1317) */}
                  <div className="flex items-center gap-[8px] w-full">
                    <button
                      type="button"
                      onClick={() => handleAddSet(ex.id)}
                      className={`flex-1 ${
                        isContrast
                          ? 'bg-[#090d16] hover:bg-[#151413] text-[#ffb95f]'
                          : 'bg-[#393a2f] hover:bg-[#46483b] text-[#d3e156]'
                      } py-[8px] rounded-[12px] flex items-center justify-center gap-[6px] text-[12px] leading-[16px] transition-colors`}
                    >
                      <Plus className="w-[12px] h-[12px] stroke-[2.5]" />
                      <span>Adicionar Série</span>
                    </button>

                    {ex.sets.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveSet(ex.id, ex.sets[ex.sets.length - 1].id)}
                        className={`${
                          isContrast
                            ? 'bg-[#090d16] hover:bg-[#151413] text-[#94a3b8] hover:text-[#ff6e61]'
                            : 'bg-[#2a2b21] hover:bg-[#393a2f] text-[#64748b] hover:text-[#ff6e61]'
                        } px-[10px] py-[8px] rounded-[12px] text-[11px] leading-[16px] transition-colors shrink-0`}
                        title="Remover última série"
                      >
                        -1 série
                      </button>
                    )}
                  </div>

                  {/* Active Rest Time Selector right below Adicionar Série (Figma Node 56:153) */}
                  <div
                    className={`mt-[6px] ${
                      isContrast
                        ? 'bg-[rgba(30,145,177,0.14)] border border-[rgba(30,145,177,0.49)]'
                        : 'bg-[rgba(9,13,22,0.55)]'
                    } rounded-[12px] px-[10px] py-[8px] flex items-center justify-between gap-2 w-full`}
                  >
                    <div className="flex items-center gap-[6px]">
                      <Clock
                        className={`w-[13px] h-[13px] shrink-0 ${
                          isContrast ? 'text-[#11667e]' : 'text-[#d3e156]'
                        }`}
                      />
                      <span
                        className={`text-[11px] font-medium ${
                          isContrast ? 'text-[#11667e]' : 'text-[#94a3b8]'
                        }`}
                      >
                        Descanso ativo:
                      </span>
                    </div>

                    <div className="flex items-center gap-[4px]">
                      {REST_PRESETS.map((preset) => {
                        const isSelected = restDuration === preset.seconds;
                        return (
                          <button
                            key={preset.seconds}
                            type="button"
                            onClick={() => setRestDuration(preset.seconds)}
                            className={`px-[8px] py-[3px] rounded-[6px] font-mono text-[11px] transition-colors ${
                              isSelected
                                ? isContrast
                                  ? 'bg-[#1e91b1] text-white font-bold'
                                  : 'bg-[#d3e156] text-[#100F0F] font-bold'
                                : isContrast
                                ? 'bg-white/70 text-[#11667e] hover:bg-white'
                                : 'bg-[#202017] text-[#94a3b8] hover:text-[#f8fafc]'
                            }`}
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </article>
              );
            }

            // 3. UPCOMING / NEXT EXERCISE CARD (Figma Node 30:1364)
            return (
              <article
                key={ex.id}
                onClick={() => setActiveExerciseId(ex.id)}
                className={`${
                  isContrast
                    ? 'bg-[#151413] bg-[linear-gradient(0deg,rgba(255,255,255,0.02),rgba(255,255,255,0.02))] hover:bg-[#1c1c13]'
                    : 'bg-[rgba(32,32,23,0.4)] hover:bg-[rgba(32,32,23,0.6)]'
                } rounded-[16px] p-[14px] flex flex-col gap-[10px] w-full cursor-pointer transition-colors`}
              >
                <div className="flex items-center justify-between w-full gap-2">
                  <div className="flex flex-col gap-[2px] items-start min-w-0 flex-1 pr-1">
                    <h2
                      className={`font-bold text-[13px] leading-[17px] truncate w-full ${
                        isContrast ? 'text-[#f8fafc]' : 'text-[#94a3b8]'
                      }`}
                    >
                      {ex.nomeExercicio}
                    </h2>
                    <div className="flex items-center gap-[6px] min-w-0 max-w-full">
                      <span className="font-bold text-[#64748b] text-[9px] tracking-[0.4px] uppercase leading-[13px] truncate">
                        {ex.muscleGroup}
                      </span>
                      <span className="text-[#64748b] text-[9px] shrink-0">•</span>
                      <span className="font-normal text-[#64748b] text-[11px] leading-[14px] shrink-0">
                        {completedSetsInEx}/{ex.sets.length} séries
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {!isWorkoutStarted && exercises.length > 1 && (
                      <>
                        <button
                          type="button"
                          disabled={exIndex === 0}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleMoveExercise(exIndex, 'up');
                          }}
                          className="bg-black/80 hover:bg-white/10 disabled:opacity-30 text-[#ffb95f] border border-white/[0.08] rounded-[8px] w-[28px] h-[28px] flex items-center justify-center transition-colors"
                          title="Mover para cima"
                        >
                          <ArrowUp className="w-[13px] h-[13px]" />
                        </button>
                        <button
                          type="button"
                          disabled={exIndex === exercises.length - 1}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleMoveExercise(exIndex, 'down');
                          }}
                          className="bg-black/80 hover:bg-white/10 disabled:opacity-30 text-[#ffb95f] border border-white/[0.08] rounded-[8px] w-[28px] h-[28px] flex items-center justify-center transition-colors"
                          title="Mover para baixo"
                        >
                          <ArrowDown className="w-[13px] h-[13px]" />
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setActiveExerciseId(ex.id);
                        if (isWorkoutStarted) {
                          setFocusPhase(ex.sets.some((s) => !s.completed) ? 'executing' : 'exercise_done');
                          setShowFullChecklistInFocus(false);
                        }
                      }}
                      className="bg-[#f59e0b]/15 hover:bg-[#f59e0b]/25 border border-[#f59e0b]/30 text-[#ffb95f] px-[12px] py-[4px] rounded-[8px] text-[12px] font-semibold leading-[16px] shrink-0 transition-colors"
                    >
                      {isWorkoutStarted ? 'Focar' : 'Editar'}
                    </button>
                  </div>
                </div>

                {/* Last Workout Reference Bar (Figma Node 30:1383) */}
                <div
                  className={`${
                    isContrast ? 'bg-black' : 'bg-[rgba(32,32,23,0.6)]'
                  } px-[8px] py-[6px] rounded-[8px] flex items-center justify-between w-full`}
                >
                  <span className="font-normal text-[#64748b] text-[12px] leading-[16px]">
                    Último treino:
                  </span>
                  <span className="font-mono font-normal text-[#94a3b8] text-[12px] leading-[16px]">
                    {past ? `${past.cargaKg} kg × ${past.reps} reps` : 'Sem registro anterior'}
                  </span>
                </div>
              </article>
            );
          })}

          {/* Add Exercise Action Button (Figma Node 30:1389) */}
          {exercises.length > 0 && (
            <div className="pt-[4px] w-full">
              <button
                type="button"
                onClick={() => setIsAddExerciseModalOpen(true)}
                className={`${
                  isContrast
                    ? 'bg-[rgba(255,185,95,0.15)] hover:bg-[rgba(255,185,95,0.25)] text-[#ffb95f]'
                    : 'bg-[rgba(32,32,23,0.4)] hover:bg-[rgba(32,32,23,0.7)] text-[#94a3b8] hover:text-[#f8fafc]'
                } py-[12px] rounded-[16px] flex items-center justify-center gap-[8px] w-full text-[14px] font-medium leading-[20px] transition-colors`}
              >
                <span
                  className={`w-[16px] h-[16px] rounded-full border ${
                    isContrast ? 'border-[#ffb95f]' : 'border-[#94a3b8]'
                  } flex items-center justify-center`}
                >
                  <Plus className="w-[10px] h-[10px]" />
                </span>
                <span>Adicionar Exercício à Ficha</span>
              </button>
            </div>
          )}
        </div>
        )}
      </main>

      {/* ===================================================================
          MODAL: TROCAR PRÓXIMO EXERCÍCIO (Focus Mode Swap)
         =================================================================== */}
      {isSwapNextModalOpen && (
        <div
          className="fixed inset-0 z-[60] bg-black/85 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-200"
          onClick={() => setIsSwapNextModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[448px] bg-[#100F0F] border-t sm:border border-white/10 rounded-t-[24px] sm:rounded-[24px] shadow-2xl max-h-[85vh] flex flex-col overflow-hidden"
          >
            <div className="w-12 h-1 bg-white/20 rounded-full mx-auto mt-3 sm:hidden shrink-0" />

            <div className="px-5 pt-4 pb-3 border-b border-white/10 flex items-start justify-between gap-2 shrink-0">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-[0.8px] text-[#ffb95f]">
                  Ajustar Fila do Treino
                </span>
                <h2 className="font-heading font-bold text-[#f8fafc] text-[20px] uppercase leading-[24px] mt-0.5">
                  TROCAR PRÓXIMO EXERCÍCIO
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setIsSwapNextModalOpen(false)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-[#94a3b8] hover:text-white flex items-center justify-center shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto flex-1 space-y-5 scrollbar-none">
              {/* Remaining exercises already in this workout */}
              {(() => {
                const remainingInWorkout = exercises.filter(
                  (e) => e.id !== focusedExercise?.id && e.sets.some((s) => !s.completed)
                );
                if (remainingInWorkout.length === 0) return null;
                return (
                  <div className="space-y-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#94a3b8] block">
                      Restantes nesta ficha
                    </span>
                    <div className="space-y-1.5">
                      {remainingInWorkout.map((ex) => {
                        const isCurrentlyNext = nextQueuedExercise?.id === ex.id;
                        const previewSrc = ex.thumbnailUrl || ex.gifUrl;
                        return (
                          <div
                            key={ex.id}
                            className={`w-full px-2.5 py-2 rounded-[12px] border flex items-center justify-between gap-2 transition-colors ${
                              isCurrentlyNext
                                ? 'bg-[#f59e0b]/15 border-[#f59e0b]/50'
                                : 'bg-[#151413] hover:bg-white/[0.04] border-white/[0.08]'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => handleSelectNextFromWorkout(ex.id)}
                              className="flex-1 flex items-center gap-2.5 text-left min-w-0"
                            >
                              <div className="w-10 h-10 rounded-[8px] bg-white border border-white/15 flex items-center justify-center shrink-0 overflow-hidden">
                                {previewSrc ? (
                                  <img
                                    src={previewSrc}
                                    alt={ex.nomeExercicio}
                                    className="w-full h-full object-contain"
                                  />
                                ) : (
                                  <Dumbbell className="h-4 w-4 text-[#64748b]" />
                                )}
                              </div>
                              <div className="min-w-0">
                                <span className="block text-[13px] font-bold text-[#f8fafc] truncate">
                                  {ex.nomeExercicio}
                                </span>
                                <span className="block text-[10px] text-[#94a3b8]">
                                  {ex.muscleGroup} • {ex.sets.length} séries
                                </span>
                              </div>
                            </button>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleOpenExerciseGuide(ex);
                                }}
                                className="p-2 rounded-[8px] bg-[#100F0F] hover:bg-white/10 text-[#ffb95f] transition-colors"
                                title="Ver execução (GIF)"
                              >
                                <Play className="w-3.5 h-3.5 fill-current" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleSelectNextFromWorkout(ex.id)}
                                className="p-2 rounded-[8px] bg-white/[0.08] hover:bg-white/[0.14] text-[#f8fafc] transition-colors"
                                title="Selecionar como próximo"
                              >
                                {isCurrentlyNext ? (
                                  <Check className="w-3.5 h-3.5 text-[#d3e156]" />
                                ) : (
                                  <ArrowRight className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}

              {/* Or pick any exercise from catalog */}
              <div className="space-y-2.5">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#94a3b8] block">
                  Ou escolher outro exercício do catálogo
                </span>
                <div className="relative">
                  <Search className="w-4 h-4 text-[#64748b] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={swapSearch}
                    onChange={(e) => setSwapSearch(e.target.value)}
                    placeholder="Buscar exercício..."
                    className="w-full h-[40px] pl-9 pr-3 rounded-[12px] bg-[#151413] border border-white/[0.08] text-[13px] text-[#f8fafc] placeholder:text-[#64748b] focus:outline-none focus:border-[#f59e0b]"
                  />
                </div>

                <div className="space-y-1.5 max-h-[240px] overflow-y-auto scrollbar-none">
                  {availableExercises
                    .filter((item) => {
                      const q = swapSearch.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        item.nomeExercicio.toLowerCase().includes(q) ||
                        item.muscleGroup.toLowerCase().includes(q)
                      );
                    })
                    .slice(0, 25)
                    .map((item) => {
                      const previewSrc = item.thumbnailUrl || item.gifUrl;
                      return (
                        <div
                          key={item.id}
                          className="w-full px-2.5 py-2 rounded-[12px] bg-[#151413] hover:bg-white/[0.04] border border-white/[0.08] flex items-center justify-between gap-2 transition-colors"
                        >
                          <button
                            type="button"
                            onClick={() => handleSelectNextFromCatalog(item)}
                            className="flex-1 flex items-center gap-2.5 text-left min-w-0"
                          >
                            <div className="w-10 h-10 rounded-[8px] bg-white border border-white/15 flex items-center justify-center shrink-0 overflow-hidden">
                              {previewSrc ? (
                                <img
                                  src={previewSrc}
                                  alt={item.nomeExercicio}
                                  className="w-full h-full object-contain"
                                />
                              ) : (
                                <Dumbbell className="h-4 w-4 text-[#64748b]" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <span className="block text-[13px] font-semibold text-[#f8fafc] truncate">
                                {item.nomeExercicio}
                              </span>
                              <span className="block text-[10px] text-[#64748b]">
                                {item.muscleGroup}
                              </span>
                            </div>
                          </button>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleOpenExerciseGuide(item);
                              }}
                              className="p-2 rounded-[8px] bg-[#100F0F] hover:bg-white/10 text-[#ffb95f] transition-colors"
                              title="Ver execução (GIF)"
                            >
                              <Play className="w-3.5 h-3.5 fill-current" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSelectNextFromCatalog(item)}
                              className="p-2 rounded-[8px] bg-[#f8fafc] hover:bg-white text-[#100F0F] transition-colors"
                              title="Selecionar como próximo"
                            >
                              <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* STICKY BOTTOM CONTROLS (Only shown in Preparation Mode before clicking Iniciar Treino) */}
      {!isWorkoutStarted && exercises.length > 0 && (
        <footer
          className={`fixed bottom-0 left-0 right-0 z-40 backdrop-blur-[12px] bg-gradient-to-t ${
            isContrast
              ? 'from-[#0e0f07] via-[rgba(14,15,7,0.95)]'
              : 'from-[#0d1117] via-[rgba(13,17,23,0.95)]'
          } to-transparent px-[16px] py-[12px]`}
        >
          <div className="max-w-md mx-auto flex flex-col gap-[10px]">
            {/* Floating Rest Timer Pill (hidden while Focus Player already displays hero rest timer) */}
            {isRestActive && !(isWorkoutStarted && focusPhase === 'resting') && (
              <div
                className={`${
                  isContrast ? 'bg-black' : 'bg-[#202017]'
                } px-[12px] py-[8px] rounded-[12px] shadow-[0px_4px_6px_-1px_rgba(0,0,0,0.2)] flex items-center justify-between w-full`}
              >
                <div className="flex items-center gap-[10px]">
                  {/* Circular mini progress indicator */}
                  <div className="relative w-[24px] h-[24px] flex items-center justify-center shrink-0">
                    <svg className="w-[24px] h-[24px] -rotate-90" viewBox="0 0 24 24">
                      <circle
                        cx="12"
                        cy="12"
                        r="9"
                        fill="none"
                        stroke="rgba(255,255,255,0.12)"
                        strokeWidth="2.5"
                      />
                      <circle
                        cx="12"
                        cy="12"
                        r="9"
                        fill="none"
                        stroke={isContrast ? '#6ECDDD' : '#D3E156'}
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeDasharray={2 * Math.PI * 9}
                        strokeDashoffset={
                          2 *
                          Math.PI *
                          9 *
                          (1 - Math.min(1, Math.max(0, restRemainingSecs / restDuration)))
                        }
                      />
                    </svg>
                    <Clock
                      className={`w-[10px] h-[10px] absolute ${
                        isContrast ? 'text-[#6ecddd]' : 'text-[#d3e156]'
                      }`}
                    />
                  </div>

                  <div className="flex flex-col items-start">
                    <span
                      className={`font-medium text-[9px] tracking-[0.45px] uppercase leading-[14px] ${
                        isContrast ? 'text-[#f8fafc]' : 'text-[#64748b]'
                      }`}
                    >
                      DESCANSO ATIVO
                    </span>
                    <span
                      className={`font-mono font-bold text-[12px] leading-[16px] ${
                        isContrast ? 'text-[#6ecddd]' : 'text-[#effe6f]'
                      }`}
                    >
                      {formatRestTime(restRemainingSecs)}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-[4px]">
                  <button
                    type="button"
                    onClick={() => handleAddRestSeconds(30)}
                    className={`${
                      isContrast
                        ? 'bg-[#f8fafc] hover:bg-white text-[#64748b]'
                        : 'bg-[#393a2f] hover:bg-[#46483b] text-[#94a3b8] hover:text-[#f8fafc]'
                    } px-[8px] py-[4px] rounded-[4px] font-mono font-bold text-[11px] leading-[20px] transition-colors`}
                  >
                    +30s
                  </button>
                  <button
                    type="button"
                    onClick={handleSkipRestTimer}
                    className={`${
                      isContrast
                        ? 'bg-[#f8fafc] hover:bg-white text-[#f59e0b]'
                        : 'bg-[#393a2f] hover:bg-[#46483b] text-[#94a3b8] hover:text-[#f8fafc]'
                    } w-[28px] h-[28px] rounded-[4px] flex items-center justify-center transition-colors`}
                    title="Pular descanso"
                  >
                    <X className="w-[12px] h-[12px]" />
                  </button>
                </div>
              </div>
            )}

            {/* Bottom Action Pill Buttons */}
            {!isWorkoutStarted ? (
              /* BEFORE WORKOUT STARTS: High-Voltage White Pill Button "INICIAR TREINO" */
              <button
                type="button"
                onClick={handleStartWorkout}
                className="bg-[#f8fafc] hover:bg-white min-h-[48px] pl-[16px] pr-[8px] py-[8px] rounded-full shadow-[0px_8px_20px_-4px_rgba(255,255,255,0.08)] flex items-center justify-between w-full transition-transform active:scale-[0.98]"
              >
                <span className="font-heading font-semibold text-[#100F0F] text-[18px] tracking-[0.45px] uppercase leading-[24px]">
                  INICIAR TREINO
                </span>
                <span
                  className={`${
                    isContrast ? 'bg-[#ffb95f]' : 'bg-[#effe6f]'
                  } rounded-full w-[32px] h-[32px] shrink-0 flex items-center justify-center`}
                >
                  <svg
                    width="12"
                    height="12"
                    viewBox="0 0 12 12"
                    fill="none"
                    xmlns="http://www.w3.org/2000/svg"
                  >
                    <path
                      d="M9.13125 6.75H0V5.25H9.13125L4.93125 1.05L6 0L12 6L6 12L4.93125 10.95L9.13125 6.75V6.75"
                      fill="#202017"
                    />
                  </svg>
                </span>
              </button>
            ) : (
              /* WHILE WORKOUT IS RUNNING: "FINALIZAR TREINO" + "PAUSAR" Pill Buttons */
              <div className="flex items-start gap-[8px] w-full">
                {/* Primary Pill Button: FINALIZAR TREINO (Figma Node 54:144) */}
                <button
                  type="button"
                  onClick={handleFinishWorkout}
                  disabled={isFinishing || completedSetsCount === 0}
                  className="bg-[#f8fafc] hover:bg-white disabled:opacity-50 flex-1 min-h-[48px] pl-[16px] pr-[8px] py-[8px] rounded-full shadow-[0px_8px_20px_-4px_rgba(255,255,255,0.08)] flex items-center justify-between transition-transform active:scale-[0.98]"
                >
                  <span className="font-heading font-semibold text-[#100F0F] tracking-[0.45px] uppercase leading-[24px] whitespace-nowrap">
                    {isFinishing ? (
                      <span className="text-[16px]">SALVANDO...</span>
                    ) : (
                      <>
                        <span className="text-[18px]">FINALIZAR TREINO </span>
                        <span className="text-[13px]">({completedSetsCount} SÉRIES)</span>
                      </>
                    )}
                  </span>
                  <span
                    className={`${
                      isContrast ? 'bg-[#ffb95f]' : 'bg-[#effe6f]'
                    } rounded-full w-[32px] h-[32px] shrink-0 flex items-center justify-center`}
                  >
                    <svg
                      width="12"
                      height="12"
                      viewBox="0 0 12 12"
                      fill="none"
                      xmlns="http://www.w3.org/2000/svg"
                    >
                      <path
                        d="M9.13125 6.75H0V5.25H9.13125L4.93125 1.05L6 0L12 6L6 12L4.93125 10.95L9.13125 6.75V6.75"
                        fill="#202017"
                      />
                    </svg>
                  </span>
                </button>

                {/* Secondary Pill Button: PAUSAR / RETOMAR (Styled like TROCAR on Dashboard) */}
                <button
                  type="button"
                  onClick={handleTogglePause}
                  className="bg-transparent hover:bg-white/5 border border-[#f8fafc] min-w-[132px] min-h-[48px] pl-[16px] pr-[8px] py-[8px] rounded-full flex items-center justify-between transition-transform active:scale-[0.98] shrink-0"
                >
                  <span className="font-heading font-semibold text-[#f8fafc] text-[18px] tracking-[0.45px] uppercase leading-[24px] whitespace-nowrap">
                    {isTimerPaused ? 'RETOMAR' : 'PAUSAR'}
                  </span>
                  <span
                    className={`${
                      isTimerPaused ? 'bg-[#f59e0b]' : 'bg-[#1e91b1]'
                    } rounded-full w-[32px] h-[32px] shrink-0 flex items-center justify-center`}
                  >
                    {isTimerPaused ? (
                      <Play className="w-[14px] h-[14px] text-[#f8fafc] fill-current ml-0.5" />
                    ) : (
                      <Pause className="w-[14px] h-[14px] text-[#f8fafc] fill-current" />
                    )}
                  </span>
                </button>
              </div>
            )}
          </div>
        </footer>
      )}

      {/* Modal: Add Exercise Selector (Restyled with New UI) */}
      {isAddExerciseModalOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div className="bg-[#151413] bg-[linear-gradient(0deg,rgba(255,255,255,0.02),rgba(255,255,255,0.02))] border border-[rgba(255,255,255,0.08)] rounded-[16px] p-4 shadow-2xl w-full max-w-md max-h-[82vh] flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-3 border-b border-[rgba(255,255,255,0.08)] shrink-0">
              <h2 className="font-heading font-semibold text-[#f8fafc] text-[18px] uppercase tracking-[-0.18px] flex items-center gap-2">
                <Dumbbell className="h-5 w-5 text-[#ffb95f]" /> Escolher Exercício
              </h2>
              <button
                onClick={() => setIsAddExerciseModalOpen(false)}
                className="p-1.5 text-[#94a3b8] hover:text-[#f8fafc] rounded-[8px] bg-black"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Search Input */}
            <div className="relative my-3 shrink-0">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#64748b]" />
              <input
                type="text"
                placeholder="Buscar por nome (ex: Supino, Agachamento)..."
                value={exerciseSearch}
                onChange={(e) => setExerciseSearch(e.target.value)}
                className="w-full bg-black border border-[rgba(255,255,255,0.08)] rounded-[12px] pl-10 pr-4 py-2.5 text-xs text-[#f8fafc] focus:outline-none focus:border-[#ffb95f] transition-colors"
              />
            </div>

            {/* Muscle Filter Horizontal Scroll */}
            <div className="flex items-center gap-1.5 overflow-x-auto py-1.5 mb-1 scrollbar-none shrink-0">
              {['Todos', ...MUSCLE_GROUPS].map((mg) => (
                <button
                  key={mg}
                  onClick={() => setFilterMuscle(mg)}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    filterMuscle === mg
                      ? 'bg-[#ffb95f] text-[#151413] font-bold'
                      : 'bg-black text-[#94a3b8] hover:text-[#f8fafc]'
                  }`}
                >
                  {mg}
                </button>
              ))}
            </div>

            {/* Exercise List */}
            <div className="flex-1 min-h-0 overflow-y-auto space-y-2 py-2 pr-1 mt-1">
              {loadingAvailableExercises ? (
                <div className="py-8 text-center text-xs text-[#94a3b8]">
                  Carregando exercícios...
                </div>
              ) : (
                availableExercises
                  .filter((ex) => {
                    const matchesSearch = ex.nomeExercicio
                      .toLowerCase()
                      .includes(exerciseSearch.toLowerCase());
                    const matchesMuscle =
                      filterMuscle === 'Todos' || ex.muscleGroup === filterMuscle;
                    return matchesSearch && matchesMuscle;
                  })
                  .map((ex) => {
                    const past = latestLogsCache[ex.id];
                    const previewSrc = ex.thumbnailUrl || ex.gifUrl;
                    return (
                      <div
                        key={ex.id}
                        className="w-full p-2.5 rounded-[12px] bg-black hover:bg-white/[0.04] border border-white/[0.06] flex items-center justify-between transition-all group"
                      >
                        <button
                          type="button"
                          onClick={() => handleAddExerciseToWorkout(ex)}
                          className="flex-1 flex items-center gap-3 text-left min-w-0 pr-2"
                        >
                          <div className="w-11 h-11 rounded-[8px] bg-white border border-white/15 flex items-center justify-center shrink-0 overflow-hidden relative">
                            {previewSrc ? (
                              <img
                                src={previewSrc}
                                alt={ex.nomeExercicio}
                                className="w-full h-full object-contain"
                              />
                            ) : (
                              <Dumbbell className="h-5 w-5 text-[#64748b]" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-[#f8fafc] group-hover:text-[#ffb95f] transition-colors truncate">
                              {ex.nomeExercicio}
                            </p>
                            <p className="text-[10px] text-[#94a3b8] mt-0.5 truncate">
                              {ex.muscleGroup}{' '}
                              {past ? `• Último: ${past.cargaKg}kg × ${past.reps}` : ''}
                            </p>
                          </div>
                        </button>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenExerciseGuide(ex);
                            }}
                            className="p-2 rounded-[8px] bg-[#151413] hover:bg-[#ffb95f] text-[#ffb95f] hover:text-[#151413] transition-colors"
                            title="Ver execução (GIF e instruções)"
                          >
                            <Play className="h-3.5 w-3.5 fill-current" />
                          </button>

                          <button
                            type="button"
                            onClick={() => handleAddExerciseToWorkout(ex)}
                            className="p-2 rounded-[8px] bg-[#ffb95f] text-[#151413] hover:bg-[#f59e0b] transition-colors"
                            title="Adicionar ao treino"
                          >
                            <Plus className="h-3.5 w-3.5 stroke-[2.5]" />
                          </button>
                        </div>
                      </div>
                    );
                  })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Discard Confirmation Modal */}
      {isDiscardConfirmOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div className="bg-[#151413] bg-[linear-gradient(0deg,rgba(255,255,255,0.02),rgba(255,255,255,0.02))] border border-[rgba(255,255,255,0.08)] rounded-[16px] p-6 shadow-2xl w-full max-w-sm text-center space-y-4">
            <div className="w-12 h-12 rounded-[12px] bg-[#ff6e61]/10 text-[#ff6e61] flex items-center justify-center mx-auto">
              <AlertCircle className="h-6 w-6" />
            </div>
            <h3 className="font-heading font-semibold text-[#f8fafc] text-[18px] uppercase">
              Descartar treino em andamento?
            </h3>
            <p className="text-xs text-[#94a3b8] leading-relaxed">
              Todas as séries e dados marcados nesta sessão serão excluídos e não poderão ser
              recuperados.
            </p>
            <div className="flex items-center gap-2 pt-2">
              <button
                onClick={() => setIsDiscardConfirmOpen(false)}
                className="flex-1 py-2.5 rounded-full bg-black hover:bg-[#1c1c13] text-[#f8fafc] text-xs font-semibold transition-colors"
              >
                Continuar
              </button>
              <button
                onClick={handleDiscardWorkout}
                className="flex-1 py-2.5 rounded-full bg-[#ff6e61] hover:opacity-90 text-white text-xs font-bold transition-opacity"
              >
                Sim, Descartar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Finish Workout Pop-up (Salvar treino / Descartar treino) */}
      {isFinishModalOpen && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/90 backdrop-blur-md p-4 animate-in fade-in duration-200"
          onClick={() => !isFinishing && setIsFinishModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[#151413] border border-white/[0.08] rounded-[20px] p-6 shadow-2xl w-full max-w-sm text-center relative overflow-hidden space-y-5"
          >
            <button
              type="button"
              disabled={isFinishing}
              onClick={() => setIsFinishModalOpen(false)}
              className="absolute top-4 right-4 w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-[#94a3b8] hover:text-white flex items-center justify-center transition-colors"
              title="Continuar treinando"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="space-y-1 pt-1">
              <span className="text-[10px] font-bold uppercase tracking-widest text-[#94a3b8]">
                Resumo da Sessão
              </span>
              <h2 className="font-heading font-bold text-2xl uppercase text-[#f8fafc]">
                Finalizar Treino?
              </h2>
              <p className="text-xs text-[#94a3b8]">
                Escolha se deseja salvar os registros deste treino ou descartá-lo.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2 text-center">
              <div className="bg-[#100F0F] border border-white/[0.06] rounded-[12px] p-3">
                <span className="block text-[10px] uppercase font-bold text-[#64748b]">
                  Tempo Total
                </span>
                <span className="text-sm font-bold text-[#f8fafc] font-mono">
                  {formatTimerHud(elapsedSeconds)}
                </span>
              </div>

              <div className="bg-[#100F0F] border border-white/[0.06] rounded-[12px] p-3">
                <span className="block text-[10px] uppercase font-bold text-[#64748b]">
                  Tempo Ativo
                </span>
                <span className="text-sm font-bold text-[#d3e156] font-mono">
                  {formatTimerHud(activeSecondsTotal)}
                </span>
              </div>

              <div className="bg-[#100F0F] border border-white/[0.06] rounded-[12px] p-3">
                <span className="block text-[10px] uppercase font-bold text-[#64748b]">
                  Em Descanso
                </span>
                <span className="text-sm font-bold text-[#94a3b8] font-mono">
                  {formatTimerHud(restSecondsTotal)}
                </span>
              </div>

              <div className="bg-[#100F0F] border border-white/[0.06] rounded-[12px] p-3">
                <span className="block text-[10px] uppercase font-bold text-[#64748b]">
                  Séries Concluídas
                </span>
                <span className="text-sm font-bold text-[#f8fafc] font-mono">
                  {completedSetsCount}
                </span>
              </div>
            </div>

            <div className="space-y-2.5 pt-1">
              <button
                type="button"
                disabled={isFinishing || completedSetsCount === 0}
                onClick={handleFinishWorkout}
                className="w-full py-3 rounded-full bg-[#f8fafc] hover:bg-white disabled:opacity-50 text-[#100F0F] font-heading font-semibold text-[16px] uppercase tracking-[0.4px] transition-all active:scale-95 flex items-center justify-center gap-2"
              >
                {isFinishing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Salvando...</span>
                  </>
                ) : (
                  <span>Salvar treino</span>
                )}
              </button>

              {completedSetsCount === 0 && (
                <p className="text-[11px] text-[#94a3b8]">
                  Conclua ao menos 1 série para poder salvar o treino.
                </p>
              )}

              <button
                type="button"
                disabled={isFinishing}
                onClick={() => {
                  setIsFinishModalOpen(false);
                  handleDiscardWorkout();
                }}
                className="w-full py-2.5 rounded-full bg-[#ff6e61]/15 hover:bg-[#ff6e61]/25 border border-[#ff6e61]/30 text-[#ff6e61] font-semibold text-xs transition-colors"
              >
                Descartar treino
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Celebration & Summary Modal */}
      {isCelebrationOpen && completedWorkoutStats && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/90 backdrop-blur-md p-4 animate-in fade-in duration-300">
          <div className="bg-[#151413] bg-[linear-gradient(0deg,rgba(255,255,255,0.02),rgba(255,255,255,0.02))] border border-[rgba(255,255,255,0.08)] rounded-[16px] p-6 shadow-2xl w-full max-w-sm text-center relative overflow-hidden space-y-5">
            <div className="absolute top-0 left-1/2 -translate-x-1/2 w-48 h-32 bg-[#ffb95f]/15 blur-3xl pointer-events-none rounded-full" />

            <div className="relative z-10 w-16 h-16 rounded-full bg-[#ffb95f]/15 text-[#ffb95f] flex items-center justify-center mx-auto">
              <Sparkles className="h-8 w-8 animate-pulse" />
            </div>

            <div className="relative z-10 space-y-1">
              <span className="text-[10px] font-bold uppercase tracking-widest text-[#ffb95f]">
                Missão Cumprida!
              </span>
              <h2 className="font-heading font-bold text-2xl uppercase text-[#f8fafc]">
                Treino Concluído!
              </h2>
              <p className="text-xs text-[#94a3b8]">
                Seus registros e cargas foram sincronizados com sucesso no seu perfil.
              </p>
            </div>

            <div className="relative z-10 grid grid-cols-2 gap-2 text-center">
              <div className="bg-black rounded-[12px] p-3">
                <span className="block text-[10px] uppercase font-bold text-[#64748b]">
                  Tempo Total
                </span>
                <span className="text-sm font-bold text-[#f8fafc] font-mono">
                  {formatTimerHud(completedWorkoutStats.durationSecs)}
                </span>
              </div>

              <div className="bg-black rounded-[12px] p-3">
                <span className="block text-[10px] uppercase font-bold text-[#64748b]">
                  Tempo Ativo
                </span>
                <span className="text-sm font-bold text-[#d3e156] font-mono">
                  {formatTimerHud(completedWorkoutStats.activeSecs)}
                </span>
              </div>

              <div className="bg-black rounded-[12px] p-3">
                <span className="block text-[10px] uppercase font-bold text-[#64748b]">
                  Em Descanso
                </span>
                <span className="text-sm font-bold text-[#94a3b8] font-mono">
                  {formatTimerHud(completedWorkoutStats.restSecs)}
                </span>
              </div>

              <div className="bg-black rounded-[12px] p-3">
                <span className="block text-[10px] uppercase font-bold text-[#64748b]">
                  Séries Concluídas
                </span>
                <span className="text-sm font-bold text-[#ffb95f] font-mono">
                  {completedWorkoutStats.totalSets}
                </span>
              </div>
            </div>

            <div className="relative z-10 space-y-2 pt-2">
              <button
                onClick={() => {
                  if (storageKey) localStorage.removeItem(storageKey);
                  router.replace('/dashboard');
                }}
                className="w-full py-3 rounded-full bg-[#f8fafc] hover:bg-white text-[#151413] font-heading font-semibold text-[16px] uppercase tracking-[0.4px] transition-all active:scale-95"
              >
                Voltar ao Início
              </button>
              <button
                onClick={() => {
                  if (storageKey) localStorage.removeItem(storageKey);
                  router.replace('/strength');
                }}
                className="w-full py-2.5 rounded-full bg-black hover:bg-[#1c1c13] text-[#f8fafc] font-semibold text-xs transition-colors"
              >
                Ver Histórico de Cargas
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Workout Paused Reminder ("Deseja despausar?") */}
      {isResumeConfirmOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/85 backdrop-blur-md p-4 animate-in fade-in duration-200"
          onClick={() => {
            pendingPausedActionRef.current = null;
            setIsResumeConfirmOpen(false);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[#151413] border border-white/[0.08] rounded-[20px] p-6 shadow-2xl w-full max-w-sm text-center space-y-4"
          >
            <div className="w-12 h-12 rounded-full bg-[#f59e0b]/15 text-[#ffb95f] flex items-center justify-center mx-auto">
              <Pause className="w-5 h-5" />
            </div>

            <div className="space-y-1">
              <h2 className="font-heading font-bold text-[20px] uppercase text-[#f8fafc]">
                Treino em pausa
              </h2>
              <p className="text-xs text-[#94a3b8] leading-relaxed">
                Seu treino está pausado no momento. Deseja despausar agora para continuar?
              </p>
            </div>

            <div className="space-y-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  handleTogglePause();
                  setIsResumeConfirmOpen(false);
                  const fn = pendingPausedActionRef.current;
                  pendingPausedActionRef.current = null;
                  if (fn) fn();
                }}
                className="w-full py-3 rounded-full bg-[#f8fafc] hover:bg-white text-[#100F0F] font-heading font-semibold text-[15px] uppercase tracking-[0.4px] transition-all active:scale-95"
              >
                Despausar e continuar
              </button>
              <button
                type="button"
                onClick={() => {
                  pendingPausedActionRef.current = null;
                  setIsResumeConfirmOpen(false);
                }}
                className="w-full py-2.5 rounded-full bg-[#100F0F] hover:bg-white/[0.06] border border-white/[0.12] text-[#94a3b8] hover:text-[#f8fafc] font-semibold text-xs transition-colors"
              >
                Manter pausado
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Exercise Demonstration (GIF + Descrição) */}
      {exerciseGuideModal && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-in fade-in duration-200">
          <div className="bg-[#151413] bg-[linear-gradient(0deg,rgba(255,255,255,0.02),rgba(255,255,255,0.02))] border border-[rgba(255,255,255,0.08)] rounded-[16px] p-5 shadow-2xl w-full max-w-sm flex flex-col max-h-[90vh] space-y-4">
            <div className="flex items-start justify-between border-b border-[rgba(255,255,255,0.08)] pb-3">
              <div className="space-y-0.5 pr-2 min-w-0">
                <div className="flex items-center gap-1.5">
                  <div className="p-1 rounded-[6px] bg-[#ffb95f]/15 text-[#ffb95f]">
                    <Play className="h-3.5 w-3.5 fill-current" />
                  </div>
                  <h3 className="font-bold text-[#f8fafc] text-sm truncate">
                    {exerciseGuideModal.nomeExercicio}
                  </h3>
                </div>
                <span className="text-[10px] font-bold text-[#ffb95f] uppercase tracking-wider block">
                  {exerciseGuideModal.muscleGroup}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setExerciseGuideModal(null)}
                className="text-[#94a3b8] hover:text-[#f8fafc] p-1 rounded-[8px] bg-black"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="relative w-full rounded-[12px] overflow-hidden bg-black flex items-center justify-center min-h-[200px] max-h-72">
              {exerciseGuideModal.gifUrl ? (
                <img
                  src={exerciseGuideModal.gifUrl}
                  alt={`Execução de ${exerciseGuideModal.nomeExercicio}`}
                  className="w-full h-full object-contain max-h-72"
                  onError={(e) => {
                    const target = e.currentTarget;
                    if (
                      exerciseGuideModal.thumbnailUrl &&
                      target.src !== exerciseGuideModal.thumbnailUrl
                    ) {
                      target.src = exerciseGuideModal.thumbnailUrl;
                    }
                  }}
                />
              ) : exerciseGuideModal.thumbnailUrl ? (
                <div className="relative w-full h-full flex flex-col items-center justify-center p-4">
                  <img
                    src={exerciseGuideModal.thumbnailUrl}
                    alt={exerciseGuideModal.nomeExercicio}
                    className="w-full h-44 object-contain"
                  />
                  <span className="mt-2 text-[10px] font-bold text-[#94a3b8] bg-[#151413] px-2.5 py-1 rounded-full">
                    Prévia Estática (GIF em breve)
                  </span>
                </div>
              ) : (
                <div className="p-8 text-center space-y-2">
                  <div className="w-12 h-12 rounded-[12px] bg-[#ffb95f]/15 text-[#ffb95f] flex items-center justify-center mx-auto">
                    <Dumbbell className="h-6 w-6" />
                  </div>
                  <p className="text-xs font-bold text-[#f8fafc]">Animação em breve</p>
                </div>
              )}
            </div>

            {exerciseGuideModal.description ? (
              <div className="flex-1 overflow-y-auto space-y-1.5 pr-1 scrollbar-none">
                <div className="flex items-center gap-1.5 text-[#f8fafc]">
                  <Info className="h-3.5 w-3.5 text-[#ffb95f] shrink-0" />
                  <span className="text-[11px] font-bold uppercase tracking-wider">
                    Como Executar:
                  </span>
                </div>
                <div className="bg-black p-3 rounded-[12px] text-xs text-[#94a3b8] leading-relaxed">
                  {exerciseGuideModal.description}
                </div>
              </div>
            ) : null}

            <div className="pt-2">
              <button
                type="button"
                onClick={() => setExerciseGuideModal(null)}
                className="w-full py-2.5 rounded-full bg-[#ffb95f] hover:bg-[#f59e0b] text-[#151413] font-bold text-xs transition-all active:scale-95"
              >
                Entendido
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Salvar Treino (Template) */}
      {isSaveTemplateModalOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-in fade-in duration-200">
          <div className="bg-[#151413] bg-[linear-gradient(0deg,rgba(255,255,255,0.02),rgba(255,255,255,0.02))] border border-[rgba(255,255,255,0.08)] rounded-[16px] p-5 shadow-2xl w-full max-w-md max-h-[85vh] flex flex-col space-y-4 overflow-y-auto">
            <div className="flex items-start justify-between border-b border-[rgba(255,255,255,0.08)] pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-[10px] bg-[#ffb95f]/15 text-[#ffb95f]">
                  <Bookmark className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-heading font-semibold text-[#f8fafc] text-[18px] uppercase">
                    Salvar Ficha de Treino
                  </h3>
                  <p className="text-[11px] text-[#94a3b8]">
                    Guarde esta ficha com exercícios, séries e cargas
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsSaveTemplateModalOpen(false)}
                className="p-1.5 text-[#94a3b8] hover:text-[#f8fafc] rounded-[8px] bg-black"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {saveSuccessMessage && (
              <div className="p-3 bg-[#d3e156]/15 text-[#d3e156] rounded-[12px] text-xs font-bold flex items-center gap-2">
                <Check className="h-4 w-4 stroke-[3]" /> {saveSuccessMessage}
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-[#94a3b8] block">
                Nome do Treino
              </label>
              <input
                type="text"
                value={templateNameInput}
                onChange={(e) => setTemplateNameInput(e.target.value)}
                placeholder="Ex: Treino A - Peito e Tríceps"
                className="w-full bg-black border border-[rgba(255,255,255,0.08)] focus:border-[#ffb95f] rounded-[12px] px-4 py-3 text-sm text-[#f8fafc] focus:outline-none"
              />
            </div>

            <div className="space-y-2">
              <label className="text-xs font-bold uppercase tracking-wider text-[#94a3b8] block">
                Grupos Musculares
              </label>
              <div className="grid grid-cols-2 xs:grid-cols-3 gap-2 max-h-48 overflow-y-auto pr-1">
                {MUSCLE_GROUPS.map((mg) => {
                  const isChecked = selectedMuscleGroups.includes(mg);
                  return (
                    <button
                      type="button"
                      key={mg}
                      onClick={() => handleToggleMuscleGroup(mg)}
                      className={`flex items-center gap-2 px-3 py-2 rounded-[10px] text-xs font-semibold text-left transition-all ${
                        isChecked
                          ? 'bg-[#ffb95f]/15 text-[#ffb95f] border border-[#ffb95f]'
                          : 'bg-black text-[#94a3b8] hover:text-[#f8fafc]'
                      }`}
                    >
                      <span className="truncate">{mg}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsSaveTemplateModalOpen(false)}
                className="flex-1 py-2.5 rounded-full bg-black text-[#94a3b8] font-bold text-xs"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleSaveTemplate}
                disabled={
                  isSavingTemplate || !templateNameInput.trim() || selectedMuscleGroups.length === 0
                }
                className="flex-1 py-2.5 rounded-full bg-[#ffb95f] text-[#151413] font-bold text-xs flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <Save className="h-4 w-4" />
                <span>Salvar Ficha</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Carregar Treino Salvo */}
      {isLoadTemplateModalOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-in fade-in duration-200">
          <div className="bg-[#151413] bg-[linear-gradient(0deg,rgba(255,255,255,0.02),rgba(255,255,255,0.02))] border border-[rgba(255,255,255,0.08)] rounded-[16px] p-5 shadow-2xl w-full max-w-md max-h-[82vh] flex flex-col space-y-4 overflow-hidden">
            <div className="flex items-start justify-between border-b border-[rgba(255,255,255,0.08)] pb-3 shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-[10px] bg-[#ffb95f]/15 text-[#ffb95f]">
                  <FolderDown className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-heading font-semibold text-[#f8fafc] text-[18px] uppercase">
                    Minhas Fichas Salvas
                  </h3>
                  <p className="text-[11px] text-[#94a3b8]">
                    Escolha uma ficha para carregar os exercícios
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsLoadTemplateModalOpen(false)}
                className="p-1.5 text-[#94a3b8] hover:text-[#f8fafc] rounded-[8px] bg-black"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-2.5 pr-1 scrollbar-none min-h-[160px]">
              {isLoadingTemplates ? (
                <div className="py-12 flex flex-col items-center justify-center space-y-2">
                  <Loader2 className="h-7 w-7 animate-spin text-[#ffb95f]" />
                  <span className="text-xs text-[#94a3b8]">Buscando fichas salvas...</span>
                </div>
              ) : (
                savedTemplates.map((template) => {
                  const totalSetsInTemplate = template.exercises.reduce(
                    (acc, ex) => acc + (ex.sets?.length || 0),
                    0
                  );

                  return (
                    <div
                      key={template.id}
                      className="bg-black hover:bg-[#1c1c13] rounded-[12px] p-4 transition-all space-y-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h4 className="text-sm font-bold text-[#f8fafc] truncate">
                            {template.title}
                          </h4>
                          <span className="text-[11px] text-[#94a3b8]">
                            {template.exercises.length} exercícios • {totalSetsInTemplate} séries
                          </span>
                        </div>

                        {!template.id.startsWith('default_') && (
                          <button
                            type="button"
                            onClick={(e) => handleDeleteSavedTemplate(template.id, e)}
                            disabled={deletingTemplateId === template.id}
                            className="p-1.5 text-[#64748b] hover:text-[#ff6e61] rounded-[8px]"
                            title="Excluir treino salvo"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>

                      <p className="text-[11px] text-[#94a3b8] line-clamp-1">
                        {template.exercises.map((e) => e.nomeExercicio).join(' • ')}
                      </p>

                      <button
                        type="button"
                        onClick={() => handleSelectTemplateToLoad(template)}
                        className="w-full py-2 px-4 rounded-full bg-[#ffb95f] hover:bg-[#f59e0b] text-[#151413] font-bold text-xs flex items-center justify-center gap-1"
                      >
                        <span>Carregar Ficha</span>
                        <ChevronRight className="h-4 w-4 stroke-[2.5]" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function ActiveWorkoutPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#100F0F] flex items-center justify-center text-xs text-[#94a3b8]">
          Carregando treino...
        </div>
      }
    >
      <ActiveWorkoutComponent />
    </Suspense>
  );
}
