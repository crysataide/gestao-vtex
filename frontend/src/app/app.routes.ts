import { Routes } from '@angular/router';
import { EntityListComponent } from './pages/entity-list/entity-list.component';
import { EntityDetailComponent } from './pages/entity-detail/entity-detail.component';
import { OrderListComponent } from './pages/orders/order-list.component';
import { OrderDetailComponent } from './pages/orders/order-detail.component';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'clientes' },
  { path: 'clientes', component: EntityListComponent, data: { entity: 'CL' }, title: 'Clientes' },
  { path: 'clientes/:id', component: EntityDetailComponent, data: { entity: 'CL' }, title: 'Cliente' },
  { path: 'organizacoes', component: EntityListComponent, data: { entity: 'organizations' }, title: 'Organizações' },
  { path: 'organizacoes/:id', component: EntityDetailComponent, data: { entity: 'organizations' }, title: 'Organização' },
  { path: 'centros-de-custo', component: EntityListComponent, data: { entity: 'cost_centers' }, title: 'Centros de custo' },
  { path: 'centros-de-custo/:id', component: EntityDetailComponent, data: { entity: 'cost_centers' }, title: 'Centro de custo' },
  { path: 'usuarios-b2b', component: EntityListComponent, data: { entity: 'b2b_users' }, title: 'Usuários B2B' },
  { path: 'usuarios-b2b/:id', component: EntityDetailComponent, data: { entity: 'b2b_users' }, title: 'Usuário B2B' },
  { path: 'enderecos', component: EntityListComponent, data: { entity: 'AD' }, title: 'Endereços' },
  { path: 'enderecos/:id', component: EntityDetailComponent, data: { entity: 'AD' }, title: 'Endereço' },
  { path: 'pedidos', component: OrderListComponent, title: 'Pedidos' },
  { path: 'pedidos/:account/:orderId', component: OrderDetailComponent, title: 'Pedido' },
  { path: '**', redirectTo: 'clientes' },
];
