import type * as React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, RequireAuth, useAuth } from './auth';
import { ToastProvider } from './components/ui';
import { SectionColorsProvider } from './sectionColors';
import { ContextMenuProvider } from '@anthem/renderer';
import { FontFaces } from './fonts';
import { Shell } from './components/Shell';
import { Login } from './pages/Login';
import { Setup } from './pages/Setup';
import { Dashboard } from './pages/Dashboard';
import { ServiceEditor } from './pages/ServiceEditor';
import { Songs } from './pages/Songs';
import { MediaLibrary } from './pages/Media';
import { Themes } from './pages/Themes';
import { Bible } from './pages/Bible';
import { Users } from './pages/Users';
import { SettingsPage } from './pages/SettingsPage';
import { ShareService } from './pages/ShareService';
import { Signage } from './pages/Signage';
import { TabletStage } from './pages/TabletStage';
import { ResetPassword } from './pages/ResetPassword';
import { AudienceLive } from './pages/AudienceLive';
import { SignageStudio } from './pages/SignageStudio';
import { Band } from './pages/band/Band';

function AdminOnly({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  if (user?.role !== 'admin') return <Navigate to="/" replace />;
  return <>{children}</>;
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <ToastProvider>
          <ContextMenuProvider>
          <SectionColorsProvider>
          <FontFaces />
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/setup" element={<Setup />} />
            <Route path="/reset/:token" element={<ResetPassword />} />
            <Route path="/live/:token" element={<AudienceLive />} />
            <Route path="/share/:token" element={<ShareService />} />
            <Route
              path="/signage"
              element={
                <RequireAuth>
                  <Shell><SignageStudio /></Shell>
                </RequireAuth>
              }
            />
            <Route path="/signage/:token" element={<Signage />} />
            <Route path="/stage" element={<RequireAuth><TabletStage /></RequireAuth>} />
            <Route path="/band" element={<RequireAuth><Band /></RequireAuth>} />
            <Route
              path="/"
              element={
                <RequireAuth>
                  <Shell><Dashboard /></Shell>
                </RequireAuth>
              }
            />
            <Route
              path="/services/:id"
              element={
                <RequireAuth>
                  <ServiceEditor />
                </RequireAuth>
              }
            />
            <Route
              path="/songs"
              element={
                <RequireAuth>
                  <Shell><Songs /></Shell>
                </RequireAuth>
              }
            />
            <Route
              path="/themes"
              element={
                <RequireAuth>
                  <Shell><Themes /></Shell>
                </RequireAuth>
              }
            />
            <Route
              path="/media"
              element={
                <RequireAuth>
                  <Shell><MediaLibrary /></Shell>
                </RequireAuth>
              }
            />
            <Route
              path="/bible"
              element={
                <RequireAuth>
                  <Shell><Bible /></Shell>
                </RequireAuth>
              }
            />
            <Route
              path="/users"
              element={
                <RequireAuth>
                  <AdminOnly><Shell><Users /></Shell></AdminOnly>
                </RequireAuth>
              }
            />
            <Route
              path="/settings"
              element={
                <RequireAuth>
                  <Shell><SettingsPage /></Shell>
                </RequireAuth>
              }
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          </SectionColorsProvider>
          </ContextMenuProvider>
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
