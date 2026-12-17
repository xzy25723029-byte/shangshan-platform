import { computed, ref } from "vue";

const normalize = value => value.normalize("NFKC").toLowerCase().replace(/\s+/g, "");

// 成员列表和负责人下拉使用相同的匹配规则，各自保留独立的检索词。
export function useStudentSearch(getStudents) {
  const query = ref("");
  const directory = computed(() => getStudents().map(student => ({
    student, keyword: normalize(student.name + (student.grade || "")),
  })));
  const matches = computed(() => {
    if (!query.value.trim()) return getStudents();
    const terms = query.value.trim().split(/\s+/).map(normalize);
    return directory.value
      .filter(({ keyword }) => terms.every(term => keyword.includes(term)))
      .map(({ student }) => student);
  });
  return { query, matches };
}
