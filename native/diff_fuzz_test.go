package main

import (
	"slices"
	"testing"
)

func FuzzDiffLines(f *testing.F) {
	f.Add("", "")
	f.Add("a\na\nb\n", "b\nc\nc")
	f.Add("ключ\r\n😀", "😀\nключ")
	f.Fuzz(func(t *testing.T, a, b string) {
		if len(a)+len(b) > 32768 {
			t.Skip()
		}
		forward, reverse := DiffLines(a, b), DiffLines(b, a)
		if !slices.Equal(forward.Added, reverse.Removed) || !slices.Equal(forward.Removed, reverse.Added) {
			t.Fatal("reversing a diff should swap added and removed lines")
		}
		if same := DiffLines(a, a); len(same.Added)+len(same.Removed) != 0 {
			t.Fatal("identical inputs should produce an empty diff")
		}
	})
}
