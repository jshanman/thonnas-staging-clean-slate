# Strategy Implementation: ui.components

**Component/Module:** web-angular  
**Strategy:** `ui.components`  
**Category:** ui  
**Purpose:** Reusable Angular standalone components with Input/Output bindings, Angular Material integration, and responsive design

---

## Implementation Approach

### Overview

Implements reusable UI components using Angular standalone component architecture with @Input/@Output decorators for data flow, Angular Material for pre-built components, custom component library for domain-specific widgets, and responsive design with CSS flexbox/grid.

### Technology Stack

- **Angular Components** - Standalone components with TypeScript
- **Angular Material** - UI component library (buttons, forms, dialogs, etc.)
- **@Input / @Output** - Component data binding
- **ViewChild / ContentChild** - DOM access and content projection
- **ng-content** - Content projection slots
- **CSS / SCSS** - Styling with preprocessor

### Key Components

- **Page Components** - Full-page views (LoginPage, DashboardPage, etc.)
- **Feature Components** - Domain-specific features (UserProfile, OrderList, etc.)
- **UI Components** - Reusable widgets (Button, Card, Modal, etc.)
- **Layout Components** - Page structure (Header, Sidebar, Footer, etc.)

---

## Code Patterns

### Basic Component with Input/Output

```typescript
import { Component, Input, Output, EventEmitter } from '@angular/core';
import { CommonModule } from '@angular/common';

@Component({
  selector: 'app-user-card',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="user-card">
      <h3>{{ user.name }}</h3>
      <p>{{ user.email }}</p>
      <button (click)="onEdit()">Edit</button>
    </div>
  `,
  styles: [`
    .user-card {
      padding: 1rem;
      border: 1px solid #ccc;
      border-radius: 8px;
    }
  `]
})
export class UserCardComponent {
  @Input({ required: true }) user!: User;
  @Output() edit = new EventEmitter<User>();

  onEdit() {
    this.edit.emit(this.user);
  }
}
```

### Advanced Patterns

**Content Projection:**
```typescript
@Component({
  selector: 'app-card',
  standalone: true,
  template: `
    <div class="card">
      <div class="card-header">
        <ng-content select="[header]"></ng-content>
      </div>
      <div class="card-body">
        <ng-content></ng-content>
      </div>
      <div class="card-footer">
        <ng-content select="[footer]"></ng-content>
      </div>
    </div>
  `
})
export class CardComponent {}

// Usage:
<app-card>
  <h3 header>Card Title</h3>
  <p>Card content goes here</p>
  <button footer>Action</button>
</app-card>
```

**ViewChild for DOM Access:**
```typescript
import { Component, ViewChild, ElementRef, AfterViewInit } from '@angular/core';

@Component({
  selector: 'app-search',
  standalone: true,
  template: `<input #searchInput type="text" />`
})
export class SearchComponent implements AfterViewInit {
  @ViewChild('searchInput') searchInput!: ElementRef<HTMLInputElement>;

  ngAfterViewInit() {
    this.searchInput.nativeElement.focus();
  }
}
```

**Angular Material Integration:**
```typescript
import { Component } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [MatButtonModule, MatCardModule, MatIconModule],
  template: `
    <mat-card>
      <mat-card-header>
        <mat-card-title>Dashboard</mat-card-title>
      </mat-card-header>
      <mat-card-content>
        <p>Welcome to the dashboard</p>
      </mat-card-content>
      <mat-card-actions>
        <button mat-raised-button color="primary">
          <mat-icon>add</mat-icon>
          New Item
        </button>
      </mat-card-actions>
    </mat-card>
  `
})
export class DashboardComponent {}
```

**Smart vs Dumb Components:**
```typescript
// Smart Component (Container) - Has business logic
@Component({
  selector: 'app-users-container',
  standalone: true,
  imports: [UserListComponent],
  template: `
    <app-user-list 
      [users]="users$ | async"
      (edit)="onEdit($event)"
      (delete)="onDelete($event)">
    </app-user-list>
  `
})
export class UsersContainerComponent {
  users$ = inject(UserService).getUsers();

  onEdit(user: User) {
    // Handle edit logic
  }

  onDelete(user: User) {
    // Handle delete logic
  }
}

// Dumb Component (Presentational) - Pure UI, no business logic
@Component({
  selector: 'app-user-list',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div *ngFor="let user of users">
      <p>{{ user.name }}</p>
      <button (click)="edit.emit(user)">Edit</button>
      <button (click)="delete.emit(user)">Delete</button>
    </div>
  `
})
export class UserListComponent {
  @Input() users: User[] = [];
  @Output() edit = new EventEmitter<User>();
  @Output() delete = new EventEmitter<User>();
}
```

---

## Configuration

### Required Settings

**Material Theme:**
```scss
// styles.scss
@use '@angular/material' as mat;

@include mat.core();

$theme: mat.define-theme((
  color: (
    theme-type: light,
    primary: mat.$azure-palette,
  ),
));

html {
  @include mat.all-component-themes($theme);
}
```

**Component Registration:**
```typescript
// Components are standalone, imported where needed
import { UserCardComponent } from './components/user-card.component';

@Component({
  imports: [UserCardComponent],
  // ...
})
```

### Environment Variables

- No environment variables (pure UI components)

---

## Best Practices

- ✅ **Use @Input/@Output** - Unidirectional data flow
- ✅ **Standalone components** - Self-contained, reusable
- ✅ **Smart/Dumb pattern** - Separate logic from presentation
- ✅ **OnPush change detection** - Performance optimization
- ✅ **Content projection** - Flexible component composition

---

## Common Pitfalls

### ❌ Mutating @Input Properties

**Wrong:**
```typescript
@Input() user!: User;

ngOnInit() {
  this.user.name = 'Changed'; // Mutates parent data!
}
```

**Correct:**
```typescript
@Input() user!: User;
@Output() userChange = new EventEmitter<User>();

onNameChange(newName: string) {
  this.userChange.emit({ ...this.user, name: newName });
}
```

### ❌ Not Using trackBy in *ngFor

**Wrong:**
```html
<div *ngFor="let user of users">
  {{ user.name }}
</div>
```

**Correct:**
```html
<div *ngFor="let user of users; trackBy: trackByUserId">
  {{ user.name }}
</div>

<!-- Component -->
trackByUserId(index: number, user: User): string {
  return user.id;
}
```

---

## Testing Strategy

### Unit Tests

```typescript
describe('UserCardComponent', () => {
  let component: UserCardComponent;
  let fixture: ComponentFixture<UserCardComponent>;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [UserCardComponent]
    });
    fixture = TestBed.createComponent(UserCardComponent);
    component = fixture.componentInstance;
  });

  it('should emit edit event', () => {
    const user: User = { id: '1', name: 'Test', email: 'test@example.com' };
    component.user = user;

    spyOn(component.edit, 'emit');
    component.onEdit();

    expect(component.edit.emit).toHaveBeenCalledWith(user);
  });
});
```

---

## Security Considerations

- ✅ **Sanitize user input** - Angular sanitizes by default
- ✅ **Use Angular pipes** - Transform data safely
- ✅ **Avoid innerHTML** - Use text interpolation instead
- ✅ **Validate @Input** - Check required inputs in ngOnInit
- ✅ **Secure event handlers** - Validate data before emitting

---

## Performance Optimization

- **OnPush change detection** - Use for stateless components
- **trackBy in *ngFor** - Optimize list rendering
- **Lazy loading** - Load components on demand
- **Pure pipes** - Cache pipe transformations
- **Virtual scrolling** - For large lists (Angular CDK)

---

## Related Strategies

- `ui.angular` - Angular framework fundamentals
- `ui.state-management.rxjs` - Component-service communication
- `ui.reactive` - Reactive data binding
- `comms.http.rest` - Components consume HTTP data

---

## See Also

- [web-angular.md](../web-angular.md) - Full component/module documentation
- [Angular Components Guide](https://angular.io/guide/component-overview)
- [Angular Material](https://material.angular.io/)

---

