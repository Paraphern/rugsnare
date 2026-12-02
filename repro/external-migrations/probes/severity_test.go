package view
import "testing"
func TestAliases(t *testing.T){for _,x:=range []string{"semi-breaking","risky","requires attention","breaking","not-a-severity"}{_,bad:=HasInvalidSeverity([]string{x});t.Log(x,!bad)}}
