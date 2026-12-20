import { useCallback, useEffect, useRef, useState } from 'react';
import {
  type Folder,
  type ImageAnalysisReport,
  type ImageCategory,
  type Language,
  type MangaProject,
  type MangaScriptResult,
  type NavSection,
  type NotificationItem,
  type ProviderStatusMap,
  type ReferenceImage,
  type ReferenceLink,
  type StoryBibleEntry,
  type UserProfile,
  type WriterMessage,
} from './types';
import { getTranslations } from './lib/i18n';
import {
  createSupabaseAnalysis,
  createSupabaseBibleEntry,
  createSupabaseFolder,
  createSupabaseLink,
  createSupabaseProject,
  createSupabaseWriterMessage,
  deleteSupabaseAnalysis,
  deleteSupabaseBibleEntry,
  deleteSupabaseFolder,
  deleteSupabaseLink,
  deleteSupabaseProject,
  deleteSupabaseReferenceImage,
  deleteSupabaseScript,
  fetchUserWorkspaceData,
  isSupabaseConfigured,
  saveSupabaseScript,
  signOutSupabase,
  supabase,
  updateSupabaseBibleEntry,
  updateSupabaseLink,
  updateSupabaseProject,
  updateSupabaseReferenceImage,
  uploadSupabaseReferenceImage,
} from './lib/supabase';
import {
  clearAllLocalWorkspaceData,
  deleteLocalImageBlob,
  getLocalImageBlob,
  loadLocalFolders,
  loadLocalImagesMeta,
  loadLocalLinks,
  loadLocalProjects,
  loadLocalWorkspaceActive,
  loadNotifications,
  loadSavedAnalyses,
  loadSavedLanguage,
  loadSavedScripts,
  loadStoryBibleEntries,
  loadWriterHistory,
  saveLanguage,
  saveLocalFolders,
  saveLocalImageBlob,
  saveLocalImagesMeta,
  saveLocalLinks,
  saveLocalProjects,
  saveLocalWorkspaceActive,
  saveNotifications,
  saveSavedAnalyses,
  saveSavedScripts,
  saveStoryBibleEntries,
  saveWriterHistory,
} from './lib/localStore';
import { InkoraLogo } from './components/InkoraLogo';
import { LoginView } from './components/LoginView';
import { Sidebar } from './components/Sidebar';
import { TopHeader } from './components/TopHeader';
import { GlobalSearchModal } from './components/GlobalSearchModal';
import { ConfirmDialog } from './components/ConfirmDialog';
import { DashboardView } from './components/DashboardView';
import { ProjectsView, type ProjectFormValues } from './components/ProjectsView';
import { ImageLibraryView } from './components/ImageLibraryView';
import { LinkLibraryView, type LinkFormValues } from './components/LinkLibraryView';
import { SettingsView } from './components/SettingsView';
import { ReferenceFinderView } from './components/ReferenceFinderView';
import { ImageAnalyzerView } from './components/ImageAnalyzerView';
import { SketchToReferenceView } from './components/SketchToReferenceView';
import { ImageGeneratorView } from './components/ImageGeneratorView';
import { MangaWritingStudioView } from './components/MangaWritingStudioView';
import { OfflineIndicator } from './components/OfflineIndicator';

type PendingConfirm =
  | { type: 'delete-project'; project: MangaProject }
  | { type: 'delete-image'; image: ReferenceImage }
  | { type: 'delete-link'; link: ReferenceLink }
  | { type: 'clear-local' }
  | null;

export default function App() {
  const [lang, setLang] = useState<Language>(() => loadSavedLanguage());
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [providers, setProviders] = useState<ProviderStatusMap | null>(null);

  const [activeSection, setActiveSection] = useState<NavSection>('dashboard');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  const [projects, setProjects] = useState<MangaProject[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [images, setImages] = useState<ReferenceImage[]>([]);
  const [links, setLinks] = useState<ReferenceLink[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>(() =>
    loadNotifications()
  );

  // Stage 2–4 studio state (persisted locally and isolated per project)
  const [finderSeedQuery, setFinderSeedQuery] = useState('');
  const [savedAnalyses, setSavedAnalyses] = useState<ImageAnalysisReport[]>(() => loadSavedAnalyses());
  const [storyBible, setStoryBible] = useState<StoryBibleEntry[]>(() => loadStoryBibleEntries());
  const [writerMessages, setWriterMessages] = useState<WriterMessage[]>(() => loadWriterHistory());
  const [savedScripts, setSavedScripts] = useState<MangaScriptResult[]>(() => loadSavedScripts());

  // Modal triggers shared between Dashboard CTAs & dedicated views
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [imageModalOpen, setImageModalOpen] = useState(false);
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm>(null);

  const [toast, setToast] = useState<{ text: string; tone: 'ok' | 'err' } | null>(null);
  const localObjectUrlsRef = useRef<string[]>([]);
  const toastTimerRef = useRef<number | null>(null);

  const t = getTranslations(lang);
  const isCloudMode = user?.authMode === 'supabase_google';

  const showToast = useCallback((text: string, tone: 'ok' | 'err' = 'ok') => {
    setToast({ text, tone });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  // Sync HTML lang/dir whenever language switches
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    saveLanguage(lang);
  }, [lang]);

  // Global search keyboard shortcut (Ctrl/Cmd + K)
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && user) {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [user]);

  // Fetch server-reported integration status without exposing any secret values
  useEffect(() => {
    fetch('/api/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.providers) setProviders(data.providers as ProviderStatusMap);
      })
      .catch(() => {});
  }, []);

  // Helper to hydrate local workspace from localStorage + IndexedDB
  const hydrateLocalWorkspace = useCallback(async () => {
    localObjectUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
    localObjectUrlsRef.current = [];

    const loadedProjects = loadLocalProjects();
    const loadedFolders = loadLocalFolders();
    const loadedLinks = loadLocalLinks();
    const loadedImagesMeta = loadLocalImagesMeta();

    const hydratedImages = await Promise.all(
      loadedImagesMeta.map(async (img) => {
        const blob = await getLocalImageBlob(img.id);
        if (blob) {
          const objUrl = URL.createObjectURL(blob);
          localObjectUrlsRef.current.push(objUrl);
          return { ...img, imageUrl: objUrl };
        }
        return img;
      })
    );

    setProjects(loadedProjects);
    setFolders(loadedFolders);
    setLinks(loadedLinks);
    setImages(hydratedImages);
  }, []);

  // Cleanup object URLs on unmount
  useEffect(() => {
    return () => {
      localObjectUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);

  // Initialize Auth Session (Real Supabase Google OAuth or Local Workspace)
  useEffect(() => {
    let active = true;

    async function init() {
      if (isSupabaseConfigured && supabase) {
        try {
          const { data } = await supabase.auth.getSession();
          const sessionUser = data.session?.user;
          if (active && sessionUser) {
            const profile: UserProfile = {
              id: sessionUser.id,
              email: sessionUser.email || '',
              fullName:
                String(sessionUser.user_metadata?.full_name || sessionUser.user_metadata?.name || sessionUser.email || 'INKORA Creator'),
              avatarUrl: sessionUser.user_metadata?.avatar_url || sessionUser.user_metadata?.picture || null,
              preferredLanguage: lang,
              authMode: 'supabase_google',
            };
            setUser(profile);
            const workspace = await fetchUserWorkspaceData(sessionUser.id);
            if (active) {
              setProjects(workspace.projects);
              setFolders(workspace.folders);
              setImages(workspace.images);
              setLinks(workspace.links);
              setSavedAnalyses(workspace.analyses);
              setStoryBible(workspace.storyBible);
              setWriterMessages(workspace.writerMessages);
              setSavedScripts(workspace.savedScripts);
            }
          }
        } catch {
          if (active) {
            showToast(lang === 'ar' ? 'تعذّر تحميل بيانات الحساب السحابي.' : 'Could not load cloud workspace data.', 'err');
          }
        } finally {
          if (active) setAuthReady(true);
        }

        const { data: listener } = supabase.auth.onAuthStateChange(async (_event, session) => {
          if (!active) return;
          if (session?.user) {
            const sessionUser = session.user;
            setUser({
              id: sessionUser.id,
              email: sessionUser.email || '',
              fullName:
                String(sessionUser.user_metadata?.full_name || sessionUser.user_metadata?.name || sessionUser.email || 'INKORA Creator'),
              avatarUrl: sessionUser.user_metadata?.avatar_url || sessionUser.user_metadata?.picture || null,
              preferredLanguage: lang,
              authMode: 'supabase_google',
            });
            try {
              const workspace = await fetchUserWorkspaceData(sessionUser.id);
              if (active) {
                setProjects(workspace.projects);
                setFolders(workspace.folders);
                setImages(workspace.images);
                setLinks(workspace.links);
                setSavedAnalyses(workspace.analyses);
                setStoryBible(workspace.storyBible);
                setWriterMessages(workspace.writerMessages);
                setSavedScripts(workspace.savedScripts);
              }
            } catch {
              // Handled gracefully
            }
          } else {
            setUser(null);
            setProjects([]);
            setFolders([]);
            setImages([]);
            setLinks([]);
            setSavedAnalyses([]);
            setStoryBible([]);
            setWriterMessages([]);
            setSavedScripts([]);
          }
        });

        return () => {
          active = false;
          listener.subscription.unsubscribe();
        };
      }

      // Supabase awaiting configuration — check if user opted into Local Workspace
      if (loadLocalWorkspaceActive()) {
        await hydrateLocalWorkspace();
        if (active) {
          setUser({
            id: 'local-workspace',
            email: '',
            fullName: lang === 'ar' ? 'مساحة عمل محلية' : 'Local Workspace',
            avatarUrl: null,
            preferredLanguage: lang,
            authMode: 'local_workspace',
          });
        }
      }
      if (active) setAuthReady(true);
    }

    init();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleEnterLocalWorkspace = async () => {
    saveLocalWorkspaceActive(true);
    await hydrateLocalWorkspace();
    setUser({
      id: 'local-workspace',
      email: '',
      fullName: lang === 'ar' ? 'مساحة عمل محلية' : 'Local Workspace',
      avatarUrl: null,
      preferredLanguage: lang,
      authMode: 'local_workspace',
    });
    setActiveSection('dashboard');
  };

  const handleSignOut = async () => {
    if (isCloudMode) {
      await signOutSupabase();
    } else {
      saveLocalWorkspaceActive(false);
    }
    setUser(null);
    setSelectedProjectId(null);
    setActiveSection('dashboard');
  };

  const handleToggleLanguage = () => {
    setLang((prev) => (prev === 'ar' ? 'en' : 'ar'));
  };

  const handleMarkAllRead = () => {
    const next = notifications.map((n) => ({ ...n, read: true }));
    setNotifications(next);
    saveNotifications(next);
  };

  // ---------------- PROJECTS CRUD ----------------
  const handleCreateProject = async (values: ProjectFormValues) => {
    if (!user) return;
    if (isCloudMode) {
      const created = await createSupabaseProject(user.id, values);
      setProjects((prev) => [created, ...prev]);
    } else {
      const now = new Date().toISOString();
      const created: MangaProject = {
        id: crypto.randomUUID(),
        userId: user.id,
        name: values.name,
        description: values.description,
        genre: values.genre,
        status: 'active',
        coverUrl: values.coverUrl,
        notes: values.notes,
        chaptersCount: 0,
        charactersCount: 0,
        createdAt: now,
        updatedAt: now,
      };
      setProjects((prev) => {
        const next = [created, ...prev];
        saveLocalProjects(next);
        return next;
      });
    }
    showToast(lang === 'ar' ? 'تم إنشاء المشروع بنجاح.' : 'Project created.');
  };

  const handleUpdateProject = async (
    id: string,
    patch: Partial<ProjectFormValues & { status: 'active' | 'archived' }>
  ) => {
    if (isCloudMode) {
      const updated = await updateSupabaseProject(id, patch);
      setProjects((prev) => prev.map((p) => (p.id === id ? updated : p)));
    } else {
      const now = new Date().toISOString();
      setProjects((prev) => {
        const next = prev.map((p) => (p.id === id ? { ...p, ...patch, updatedAt: now } : p));
        saveLocalProjects(next);
        return next;
      });
    }
    showToast(lang === 'ar' ? 'تم تحديث المشروع.' : 'Project updated.');
  };

  const confirmDeleteProject = async (project: MangaProject) => {
    if (isCloudMode) {
      await deleteSupabaseProject(project.id);
    }
    setProjects((prev) => {
      const next = prev.filter((p) => p.id !== project.id);
      if (!isCloudMode) saveLocalProjects(next);
      return next;
    });
    if (selectedProjectId === project.id) setSelectedProjectId(null);
    showToast(lang === 'ar' ? 'تم حذف المشروع.' : 'Project deleted.');
  };

  // ---------------- FOLDERS CRUD ----------------
  const handleCreateFolder = async (libraryType: 'images' | 'links', name: string) => {
    if (!user) return;
    if (isCloudMode) {
      const created = await createSupabaseFolder(user.id, libraryType, name);
      setFolders((prev) => [...prev, created]);
    } else {
      const created: Folder = {
        id: crypto.randomUUID(),
        userId: user.id,
        libraryType,
        name,
        createdAt: new Date().toISOString(),
      };
      setFolders((prev) => {
        const next = [...prev, created];
        saveLocalFolders(next);
        return next;
      });
    }
  };

  const handleDeleteFolder = async (id: string) => {
    if (isCloudMode) {
      await deleteSupabaseFolder(id);
    }
    setFolders((prev) => {
      const next = prev.filter((f) => f.id !== id);
      if (!isCloudMode) saveLocalFolders(next);
      return next;
    });
    setImages((prev) => {
      const next = prev.map((i) => (i.folderId === id ? { ...i, folderId: null } : i));
      if (!isCloudMode) saveLocalImagesMeta(next);
      return next;
    });
    setLinks((prev) => {
      const next = prev.map((l) => (l.folderId === id ? { ...l, folderId: null } : l));
      if (!isCloudMode) saveLocalLinks(next);
      return next;
    });
  };

  // ---------------- IMAGES CRUD ----------------
  const handleUploadImage = async (
    file: File,
    meta: {
      title: string;
      description: string;
      category: ImageCategory;
      tags: string[];
      folderId: string | null;
      projectId: string | null;
      width: number | null;
      height: number | null;
    }
  ) => {
    if (!user) return;
    if (isCloudMode) {
      const created = await uploadSupabaseReferenceImage(user.id, file, meta);
      setImages((prev) => [created, ...prev]);
    } else {
      const id = crypto.randomUUID();
      await saveLocalImageBlob(id, file);
      const objUrl = URL.createObjectURL(file);
      localObjectUrlsRef.current.push(objUrl);
      const now = new Date().toISOString();
      const created: ReferenceImage = {
        id,
        userId: user.id,
        projectId: meta.projectId,
        folderId: meta.folderId,
        title: meta.title,
        description: meta.description,
        category: meta.category,
        tags: meta.tags,
        sourceType: 'upload',
        storagePath: null,
        imageUrl: objUrl,
        mimeType: file.type,
        fileSizeBytes: file.size,
        width: meta.width,
        height: meta.height,
        createdAt: now,
        updatedAt: now,
      };
      setImages((prev) => {
        const next = [created, ...prev];
        saveLocalImagesMeta(next);
        return next;
      });
    }
    showToast(lang === 'ar' ? 'تم حفظ الصورة في المكتبة.' : 'Reference image saved.');
  };

  const handleUpdateImage = async (
    id: string,
    patch: Partial<Pick<ReferenceImage, 'title' | 'description' | 'category' | 'tags' | 'folderId' | 'projectId'>>
  ) => {
    if (isCloudMode) {
      const updated = await updateSupabaseReferenceImage(id, patch);
      setImages((prev) => prev.map((img) => (img.id === id ? updated : img)));
    } else {
      const now = new Date().toISOString();
      setImages((prev) => {
        const next = prev.map((img) => (img.id === id ? { ...img, ...patch, updatedAt: now } : img));
        saveLocalImagesMeta(next);
        return next;
      });
    }
    showToast(lang === 'ar' ? 'تم تحديث بيانات الصورة.' : 'Image details updated.');
  };

  const confirmDeleteImage = async (image: ReferenceImage) => {
    if (isCloudMode) {
      await deleteSupabaseReferenceImage(image);
    } else {
      await deleteLocalImageBlob(image.id);
      if (image.imageUrl.startsWith('blob:')) URL.revokeObjectURL(image.imageUrl);
    }
    setImages((prev) => {
      const next = prev.filter((i) => i.id !== image.id);
      if (!isCloudMode) saveLocalImagesMeta(next);
      return next;
    });
    showToast(lang === 'ar' ? 'تم حذف الصورة.' : 'Image deleted.');
  };

  // ---------------- LINKS CRUD ----------------
  const handleCreateLink = async (values: LinkFormValues) => {
    if (!user) return;
    if (isCloudMode) {
      const created = await createSupabaseLink(user.id, values);
      setLinks((prev) => [created, ...prev]);
    } else {
      const now = new Date().toISOString();
      const created: ReferenceLink = {
        id: crypto.randomUUID(),
        userId: user.id,
        ...values,
        createdAt: now,
        updatedAt: now,
      };
      setLinks((prev) => {
        const next = [created, ...prev];
        saveLocalLinks(next);
        return next;
      });
    }
    showToast(lang === 'ar' ? 'تم حفظ الرابط في المكتبة.' : 'Reference link saved.');
  };

  const handleUpdateLink = async (id: string, patch: Partial<LinkFormValues>) => {
    if (isCloudMode) {
      const updated = await updateSupabaseLink(id, patch);
      setLinks((prev) => prev.map((l) => (l.id === id ? updated : l)));
    } else {
      const now = new Date().toISOString();
      setLinks((prev) => {
        const next = prev.map((l) => (l.id === id ? { ...l, ...patch, updatedAt: now } : l));
        saveLocalLinks(next);
        return next;
      });
    }
    showToast(lang === 'ar' ? 'تم تحديث الرابط.' : 'Link updated.');
  };

  const confirmDeleteLink = async (link: ReferenceLink) => {
    if (isCloudMode) {
      await deleteSupabaseLink(link.id);
    }
    setLinks((prev) => {
      const next = prev.filter((l) => l.id !== link.id);
      if (!isCloudMode) saveLocalLinks(next);
      return next;
    });
    showToast(lang === 'ar' ? 'تم حذف الرابط.' : 'Link deleted.');
  };

  const confirmClearLocal = async () => {
    await clearAllLocalWorkspaceData();
    localObjectUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
    localObjectUrlsRef.current = [];
    setProjects([]);
    setFolders([]);
    setImages([]);
    setLinks([]);
    setSavedAnalyses([]);
    setStoryBible([]);
    setWriterMessages([]);
    setSavedScripts([]);
    setNotifications(loadNotifications());
    showToast(t.settings.clearLocalConfirm);
  };

  // ---------------- STAGE 2–4 HELPERS ----------------
  const handleSaveDataUrlToLibrary = async (
    dataUrl: string,
    title: string,
    description: string,
    sourceType: 'generated'
  ) => {
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    const ext = blob.type === 'image/jpeg' ? 'jpg' : 'png';
    const file = new File([blob], `${title.slice(0, 40).replace(/\s+/g, '_')}.${ext}`, {
      type: blob.type || 'image/png',
    });
    await handleUploadImage(file, {
      title,
      description,
      category: 'Poses',
      tags: [sourceType],
      folderId: null,
      projectId: selectedProjectId,
      width: null,
      height: null,
    });
  };

  const handleSaveAnalysis = async (report: ImageAnalysisReport) => {
    if (isCloudMode && user) {
      try {
        const created = await createSupabaseAnalysis(user.id, report);
        setSavedAnalyses((prev) => [created, ...prev]);
        showToast(lang === 'ar' ? 'تم حفظ التحليل.' : 'Analysis saved.');
      } catch {
        showToast(lang === 'ar' ? 'تعذّر حفظ التحليل سحابياً.' : 'Failed to save analysis.', 'err');
      }
      return;
    }
    setSavedAnalyses((prev) => {
      const next = [report, ...prev];
      saveSavedAnalyses(next);
      return next;
    });
    showToast(lang === 'ar' ? 'تم حفظ التحليل.' : 'Analysis saved.');
  };

  const handleDeleteAnalysis = async (id: string) => {
    if (isCloudMode) {
      try {
        await deleteSupabaseAnalysis(id);
      } catch {
        showToast(lang === 'ar' ? 'تعذّر حذف التحليل.' : 'Failed to delete analysis.', 'err');
        return;
      }
    }
    setSavedAnalyses((prev) => {
      const next = prev.filter((a) => a.id !== id);
      if (!isCloudMode) saveSavedAnalyses(next);
      return next;
    });
  };

  const handleAddBibleEntry = async (entry: Omit<StoryBibleEntry, 'id' | 'updatedAt'>) => {
    if (isCloudMode && user) {
      try {
        const created = await createSupabaseBibleEntry(user.id, entry);
        setStoryBible((prev) => [created, ...prev]);
        showToast(lang === 'ar' ? 'تم الحفظ في Story Bible.' : 'Saved to Story Bible.');
      } catch {
        showToast(lang === 'ar' ? 'تعذّر حفظ مدخل Story Bible.' : 'Failed to save Story Bible entry.', 'err');
      }
      return;
    }
    const created: StoryBibleEntry = {
      ...entry,
      id: crypto.randomUUID(),
      updatedAt: new Date().toISOString(),
    };
    setStoryBible((prev) => {
      const next = [created, ...prev];
      saveStoryBibleEntries(next);
      return next;
    });
    showToast(lang === 'ar' ? 'تم الحفظ في Story Bible.' : 'Saved to Story Bible.');
  };

  const handleUpdateBibleEntry = async (
    id: string,
    patch: Pick<StoryBibleEntry, 'category' | 'title' | 'content'>
  ) => {
    if (isCloudMode) {
      try {
        const updated = await updateSupabaseBibleEntry(id, patch);
        setStoryBible((prev) => prev.map((e) => (e.id === id ? updated : e)));
      } catch {
        showToast(lang === 'ar' ? 'تعذّر تحديث المدخل.' : 'Failed to update entry.', 'err');
      }
      return;
    }
    const now = new Date().toISOString();
    setStoryBible((prev) => {
      const next = prev.map((e) => (e.id === id ? { ...e, ...patch, updatedAt: now } : e));
      saveStoryBibleEntries(next);
      return next;
    });
  };

  const handleDeleteBibleEntry = async (id: string) => {
    if (isCloudMode) {
      try {
        await deleteSupabaseBibleEntry(id);
      } catch {
        showToast(lang === 'ar' ? 'تعذّر حذف المدخل.' : 'Failed to delete entry.', 'err');
        return;
      }
    }
    setStoryBible((prev) => {
      const next = prev.filter((e) => e.id !== id);
      if (!isCloudMode) saveStoryBibleEntries(next);
      return next;
    });
  };

  const handleAppendWriterMessage = async (msg: WriterMessage) => {
    if (isCloudMode && user) {
      try {
        const created = await createSupabaseWriterMessage(user.id, msg);
        setWriterMessages((prev) => [...prev, created]);
      } catch {
        setWriterMessages((prev) => [...prev, msg]);
      }
      return;
    }
    setWriterMessages((prev) => {
      const next = [...prev, msg];
      saveWriterHistory(next);
      return next;
    });
  };

  const handleSaveScript = async (script: MangaScriptResult) => {
    if (isCloudMode && user) {
      try {
        const created = await saveSupabaseScript(user.id, script);
        setSavedScripts((prev) => [created, ...prev]);
        showToast(lang === 'ar' ? 'تم حفظ السيناريو.' : 'Script saved.');
      } catch {
        showToast(lang === 'ar' ? 'تعذّر حفظ السيناريو سحابياً.' : 'Failed to save script.', 'err');
      }
      return;
    }
    const withId: MangaScriptResult = {
      ...script,
      id: script.id || crypto.randomUUID(),
      createdAt: script.createdAt || new Date().toISOString(),
    };
    setSavedScripts((prev) => {
      const filtered = prev.filter((s) => s.id !== withId.id);
      const next = [withId, ...filtered];
      saveSavedScripts(next);
      return next;
    });
    showToast(lang === 'ar' ? 'تم حفظ السيناريو.' : 'Script saved.');
  };

  const handleDeleteScript = async (id: string) => {
    if (isCloudMode) {
      try {
        await deleteSupabaseScript(id);
      } catch {
        showToast(lang === 'ar' ? 'تعذّر حذف السيناريو.' : 'Failed to delete script.', 'err');
        return;
      }
    }
    setSavedScripts((prev) => {
      const next = prev.filter((s) => s.id !== id);
      if (!isCloudMode) saveSavedScripts(next);
      return next;
    });
  };

  const handleExecuteConfirm = async () => {
    const action = pendingConfirm;
    setPendingConfirm(null);
    if (!action) return;
    try {
      if (action.type === 'delete-project') await confirmDeleteProject(action.project);
      if (action.type === 'delete-image') await confirmDeleteImage(action.image);
      if (action.type === 'delete-link') await confirmDeleteLink(action.link);
      if (action.type === 'clear-local') await confirmClearLocal();
    } catch {
      showToast(lang === 'ar' ? 'حدث خطأ أثناء تنفيذ العملية.' : 'Operation failed. Please retry.', 'err');
    }
  };

  // Loading Screen
  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#0A0A0C] text-[#F4F3EF] flex flex-col items-center justify-center gap-4">
        <InkoraLogo />
        <p className="text-xs text-[#787784]">{t.auth.checkingSession}</p>
      </div>
    );
  }

  // Protected Auth Gate
  if (!user) {
    return (
      <>
        <LoginView
          lang={lang}
          onToggleLanguage={handleToggleLanguage}
          onEnterLocalWorkspace={handleEnterLocalWorkspace}
        />
        <OfflineIndicator lang={lang} />
      </>
    );
  }

  return (
    <div className="min-h-screen bg-[#0A0A0C] text-[#F4F3EF] flex">
      <Sidebar
        lang={lang}
        activeSection={activeSection}
        collapsed={sidebarCollapsed}
        mobileOpen={mobileMenuOpen}
        onSelect={(section) => {
          setActiveSection(section);
          if (section !== 'projects') setSelectedProjectId(null);
        }}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 min-w-0 flex flex-col min-h-screen">
        <TopHeader
          lang={lang}
          activeSection={activeSection}
          user={user}
          notifications={notifications}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onOpenSearch={() => setSearchOpen(true)}
          onToggleLanguage={handleToggleLanguage}
          onMarkAllRead={handleMarkAllRead}
          onNavigateSettings={() => setActiveSection('settings')}
          onSignOut={handleSignOut}
        />

        <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 pt-6">
          {activeSection === 'dashboard' && (
            <DashboardView
              lang={lang}
              user={user}
              projects={projects}
              images={images}
              links={links}
              onNavigate={setActiveSection}
              onCreateProject={() => {
                setActiveSection('projects');
                setSelectedProjectId(null);
                setProjectModalOpen(true);
              }}
              onOpenProject={(id) => {
                setSelectedProjectId(id);
                setActiveSection('projects');
              }}
              onOpenUploadImage={() => {
                setActiveSection('image-library');
                setImageModalOpen(true);
              }}
              onOpenAddLink={() => {
                setActiveSection('link-library');
                setLinkModalOpen(true);
              }}
            />
          )}

          {activeSection === 'projects' && (
            <ProjectsView
              lang={lang}
              projects={projects}
              images={images}
              links={links}
              selectedProjectId={selectedProjectId}
              createModalOpen={projectModalOpen}
              onSelectProject={setSelectedProjectId}
              onOpenCreateModal={setProjectModalOpen}
              onCreateProject={handleCreateProject}
              onUpdateProject={handleUpdateProject}
              onRequestDeleteProject={(project) =>
                setPendingConfirm({ type: 'delete-project', project })
              }
            />
          )}

          {activeSection === 'image-library' && (
            <ImageLibraryView
              lang={lang}
              isCloudMode={isCloudMode}
              images={images}
              folders={folders}
              projects={projects}
              uploadModalOpen={imageModalOpen}
              onOpenUploadModal={setImageModalOpen}
              onUploadImage={handleUploadImage}
              onUpdateImage={handleUpdateImage}
              onRequestDeleteImage={(image) =>
                setPendingConfirm({ type: 'delete-image', image })
              }
              onCreateFolder={(name) => handleCreateFolder('images', name)}
              onDeleteFolder={handleDeleteFolder}
            />
          )}

          {activeSection === 'link-library' && (
            <LinkLibraryView
              lang={lang}
              links={links}
              folders={folders}
              projects={projects}
              addModalOpen={linkModalOpen}
              onOpenAddModal={setLinkModalOpen}
              onCreateLink={handleCreateLink}
              onUpdateLink={handleUpdateLink}
              onRequestDeleteLink={(link) =>
                setPendingConfirm({ type: 'delete-link', link })
              }
              onCreateFolder={(name) => handleCreateFolder('links', name)}
              onDeleteFolder={handleDeleteFolder}
            />
          )}

          {activeSection === 'settings' && (
            <SettingsView
              lang={lang}
              user={user}
              providers={providers}
              onToggleLanguage={handleToggleLanguage}
              onSignOut={handleSignOut}
              onRequestClearLocalData={() => setPendingConfirm({ type: 'clear-local' })}
            />
          )}

          {activeSection === 'reference-finder' && (
            <ReferenceFinderView
              lang={lang}
              initialQuery={finderSeedQuery}
              onSaveLink={async (payload) => {
                await handleCreateLink({
                  url: payload.url,
                  title: payload.title,
                  description: '',
                  notes: payload.notes,
                  tags: ['reference-finder'],
                  siteName: payload.siteName,
                  thumbnailUrl: payload.thumbnailUrl,
                  folderId: null,
                  projectId: selectedProjectId,
                });
              }}
            />
          )}

          {activeSection === 'image-analyzer' && (
            <ImageAnalyzerView
              lang={lang}
              savedAnalyses={savedAnalyses}
              onSaveAnalysis={handleSaveAnalysis}
              onDeleteAnalysis={handleDeleteAnalysis}
              onSendQueryToFinder={(q) => {
                setFinderSeedQuery(q);
                setActiveSection('reference-finder');
              }}
            />
          )}

          {activeSection === 'sketch-to-reference' && (
            <SketchToReferenceView
              lang={lang}
              onSaveToLibrary={handleSaveDataUrlToLibrary}
            />
          )}

          {activeSection === 'image-generator' && (
            <ImageGeneratorView
              lang={lang}
              onSaveToLibrary={handleSaveDataUrlToLibrary}
            />
          )}

          {(activeSection === 'manga-writer' ||
            activeSection === 'story-critic' ||
            activeSection === 'fight-creator' ||
            activeSection === 'script-writer') && (
            <MangaWritingStudioView
              lang={lang}
              section={activeSection}
              projects={projects}
              storyBible={storyBible}
              messages={writerMessages}
              savedScripts={savedScripts}
              onAddBibleEntry={handleAddBibleEntry}
              onUpdateBibleEntry={handleUpdateBibleEntry}
              onDeleteBibleEntry={handleDeleteBibleEntry}
              onAppendMessage={handleAppendWriterMessage}
              onSaveScript={handleSaveScript}
              onDeleteScript={handleDeleteScript}
            />
          )}
        </main>
      </div>

      <GlobalSearchModal
        open={searchOpen}
        lang={lang}
        projects={projects}
        images={images}
        links={links}
        onClose={() => setSearchOpen(false)}
        onSelectProject={(projectId) => {
          setSelectedProjectId(projectId);
          setActiveSection('projects');
        }}
        onNavigate={setActiveSection}
      />

      <ConfirmDialog
        open={pendingConfirm !== null}
        lang={lang}
        confirmLabel={
          pendingConfirm?.type === 'clear-local'
            ? t.settings.clearLocalData
            : t.common.delete
        }
        body={
          pendingConfirm?.type === 'clear-local'
            ? t.settings.clearLocalWarning
            : t.common.confirmDeleteBody
        }
        onConfirm={handleExecuteConfirm}
        onCancel={() => setPendingConfirm(null)}
      />

      {toast && (
        <div
          role="status"
          className={`fixed bottom-5 end-5 z-[70] px-4 py-2.5 rounded-lg border text-xs font-medium shadow-xl transition-opacity ${
            toast.tone === 'err'
              ? 'bg-[#1F1215] border-[#E03E52]/40 text-[#F4F3EF]'
              : 'bg-[#141419] border-white/[0.14] text-[#F4F3EF]'
          }`}
        >
          {toast.text}
        </div>
      )}
      <OfflineIndicator lang={lang} />
    </div>
  );
}
