import { Routes } from '@angular/router';

export const routes: Routes = [
  { path: '', title: 'Sachet (सचेत)', loadComponent: () => import('./landing/landing').then((m) => m.Landing) },
  { path: 'purepu', title: 'Purepu case study · Sachet', loadComponent: () => import('./purepu/purepu').then((m) => m.Purepu) },
  { path: 'overview', title: 'Overview · Sachet', loadComponent: () => import('./overview/overview').then((m) => m.Overview) },
  { path: 'lakes', title: 'Lakes · Sachet', loadComponent: () => import('./lakes/lakes').then((m) => m.Lakes) },
  { path: 'lakes/:lakeId', title: 'Lake · Sachet', loadComponent: () => import('./lake-detail/lake-detail').then((m) => m.LakeDetail) },
  { path: 'review', title: 'Review queue · Sachet', loadComponent: () => import('./review/review').then((m) => m.Review) },
  { path: 'candidates', title: 'Candidates · Sachet', loadComponent: () => import('./candidates/candidates').then((m) => m.Candidates) },
  { path: 'coverage', title: 'Limits and coverage · Sachet', loadComponent: () => import('./observation-coverage/coverage').then((m) => m.Coverage) },
  { path: 'methods', title: 'Methods & sources · Sachet', loadComponent: () => import('./methods/methods').then((m) => m.Methods) },
  { path: '**', redirectTo: '' },
];
