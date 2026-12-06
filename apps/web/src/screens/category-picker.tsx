import type { Category, Project } from '../api';
import { FolderIcon } from '../icons';
import { Picker } from '../ui/picker';

type Props = { categories: Category[]; projects: Project[]; value: string; onChange: (id: string) => void };

export function CategoryPicker({ categories, projects, value, onChange }: Props) {
  const name = (text: string) => <span className="grow ell" title={text}>{text}</span>;
  const options = [...categories].sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true })).map((category) => ({
    id: category.id,
    face: name(category.name),
    content: <>{name(category.name)}<span className="meta picker-n">{projects.filter((p) => p.category_id === category.id).length}</span></>,
  }));
  const current = categories.find((category) => category.id === value);
  return <Picker listLabel="대분류" buttonLabel={`대분류 ${current?.name ?? ''}`} icon={<FolderIcon />} options={options} value={value} onChange={onChange} />;
}
