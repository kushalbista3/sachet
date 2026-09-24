import { Routes } from '@angular/router';

export const routes: Routes = [
  { path: '', loadComponent: () => import('./home/home').then((m) => m.Home) },
  { path: 'lakes/:lakeId', loadComponent: () => import('./lake-detail/lake-detail').then((m) => m.LakeDetail) },
  { path: '**', redirectTo: '' },
];
