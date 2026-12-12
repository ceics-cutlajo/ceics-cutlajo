import { PDFDocument } from "pdf-lib";

// Datos y rúbrica de ejemplo, sin datos de revisores ni de obras reales.
export function evaluacionFicticia() {
  return {
    area: "Educación",
    valor: 8,
    criterios: {
      referencias: false,
      objetivos: true,
      material: true,
      desarrollo: true,
      estructura: true,
      coherencia: true,
      relacion: true,
      metodologia: true,
    },
    textos: {
      sinopsis:
        "El ejercicio plantea una pregunta concreta. ¿En qué turno recibió más visitas la sala de lectura? Para responderla, presenta una jornada ficticia dividida en tres turnos de igual duración. El lector puede cotejar los recuentos con sus porcentajes y justificar su respuesta a partir del cuadro. El cierre distingue las visitas registradas del número de personas que acudieron a la biblioteca. Esa distinción permite reconocer qué se puede concluir y qué información adicional haría falta.",
      meritos:
        "La pregunta inicial orienta la lectura del cuadro. El lector puede comprobar que los tres turnos suman 40 visitas y que las 18 de la tarde representan el 45 % del total. La explicación final recupera el objetivo y advierte que una misma persona pudo entrar varias veces. El ejemplo permite discutir el alcance de una conclusión con datos que caben en una página.",
      defectos:
        "El texto no ofrece una referencia para quien quiera profundizar en el cálculo de porcentajes. También conviene unificar la numeración del cuadro con la de los demás ejercicios del capítulo.",
      sugerencias:
        "Conservar el orden actual de la pregunta, el método, el cuadro y la interpretación. Revisar la numeración del cuadro e incluir al final una lectura breve sobre la elección del denominador. Así el lector podrá consultar la explicación una vez resuelto el ejercicio.",
      aporte:
        "El aporte es didáctico. La escena cotidiana ayuda a distinguir dos unidades de análisis mediante una pregunta que puede resolverse con los datos disponibles.",
      rigor:
        "Sí. Los recuentos y porcentajes son consistentes. La conclusión se limita a la jornada simulada y reconoce que el registro de entradas no permite identificar a visitantes únicos.",
      perjuicio:
        "No se identifica perjuicio. El ejemplo utiliza datos simulados y no individualiza a los visitantes.",
      recomendacion:
        "Sí, con modificaciones menores. El ejercicio cumple su propósito y la incorporación de una lectura de apoyo permitiría repasar el cálculo de los porcentajes de forma autónoma.",
    },
  };
}

// La suite pública funciona sin distribuir los logotipos ni las fuentes de la editorial.
export async function plantillaFicticia() {
  const doc = await PDFDocument.create();
  const p = doc.addPage([595, 842]);
  const fuente = doc.context.obj({
    Type: "Font",
    Subtype: "Type1",
    BaseFont: "Helvetica",
    FirstChar: 32,
    LastChar: 32,
    Widths: [278],
    Encoding: "WinAnsiEncoding",
  });
  const f = doc.context.register(fuente);
  p.node.set(
    doc.context.obj("Resources"),
    doc.context.obj({
      Font: {
        Texto: f,
        TextoB: f,
        Etiqueta: f,
        Titulo: f,
        TituloB: f,
        Seccion: f,
      },
    }),
  );
  p.node.set(
    doc.context.obj("Contents"),
    doc.context.register(doc.context.stream("q Q\n")),
  );
  return Buffer.from(await doc.save());
}
