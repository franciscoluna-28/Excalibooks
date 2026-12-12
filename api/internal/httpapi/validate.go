package httpapi

import (
	"encoding/json"
	"errors"
	"reflect"
	"strings"

	"github.com/go-playground/validator/v10"
)

var validate = newValidator()

func newValidator() *validator.Validate {
	v := validator.New()

	v.RegisterTagNameFunc(func(field reflect.StructField) string {
		name := strings.SplitN(field.Tag.Get("json"), ",", 2)[0]
		if name == "" || name == "-" {
			return field.Name
		}
		return name
	})

	_ = v.RegisterValidation("jsonobject", func(field validator.FieldLevel) bool {
		raw, ok := field.Field().Interface().(json.RawMessage)
		if !ok || len(raw) == 0 {
			return false
		}
		var object map[string]json.RawMessage
		if err := json.Unmarshal(raw, &object); err != nil {
			return false
		}
		return object != nil
	})

	return v
}

func validationMessage(err error) string {
	var fieldErrors validator.ValidationErrors
	if !errors.As(err, &fieldErrors) || len(fieldErrors) == 0 {
		return "invalid request body"
	}

	fieldError := fieldErrors[0]
	switch fieldError.Tag() {
	case "required":
		return fieldError.Field() + " is required"
	case "max":
		return fieldError.Field() + " must be at most " + fieldError.Param() + " characters"
	case "jsonobject":
		return fieldError.Field() + " must be a JSON object"
	default:
		return fieldError.Field() + " is invalid"
	}
}
