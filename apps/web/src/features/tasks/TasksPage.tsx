import { NoticeProvider, NoticeRegion } from './notice'
import { TaskForm } from './TaskForm'
import { TaskList } from './TaskList'

/** Pantalla principal (`/`): formulario de alta, región de avisos y lista de tareas. */
export function TasksPage() {
  return (
    <NoticeProvider>
      <TaskForm />
      <NoticeRegion />
      <TaskList />
    </NoticeProvider>
  )
}
