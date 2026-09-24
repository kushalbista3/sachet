import { Component } from '@angular/core';
import { Health } from '../health/health';
import { Lakes } from '../lakes/lakes';

@Component({
  selector: 'app-home',
  imports: [Health, Lakes],
  template: `<app-lakes /><app-health />`,
  styles: `:host { display: grid; gap: 1rem; }`,
})
export class Home {}
